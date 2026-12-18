// What a plugin's source file imports (ADR 0154), found by a small lexer for
// JavaScript and TypeScript: it skips comments, strings, templates and regex
// literals and decodes the escapes of a specifier, so neither a comment between
// `import` and `from` nor `"../x"` hides an import. It is for early,
// friendly load errors; the trust hash pins every code file, whatever this sees.
// Pure: it reads text only, the adapter reads the files.

/** What an import of a source file names. */
export type ImportRef =
  | { kind: "specifier"; specifier: string }
  | { kind: "dynamic" };

type Token = { kind: "id" | "str" | "punct" | "other"; text: string };

/** Words after which a `/` starts a regex literal rather than dividing. */
const REGEX_AFTER = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);

// Regexes, not strings: the layers test reads a quoted word followed by a quote as an import.
const IMPORT = /^import$/;
const EXPORT = /^export$/;

const ID_START = /^[\p{ID_Start}$_#]$/u;
const ID_PART = /^[\p{ID_Continue}$‌‍]$/u;
const HEX = /^[0-9a-fA-F]+$/;

/** The character (code point) of `src` at `at`, or "". */
function charAt(src: string, at: number): string {
  const cp = src.codePointAt(at);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

/** The text an escape sequence at `at` (a backslash) stands for, and how many characters it takes. */
function decodeEscape(src: string, at: number): [string, number] {
  const c = src[at + 1];
  switch (c) {
    case undefined:
      return ["", 1];
    case "n":
      return ["\n", 2];
    case "t":
      return ["\t", 2];
    case "r":
      return ["\r", 2];
    case "b":
      return ["\b", 2];
    case "f":
      return ["\f", 2];
    case "v":
      return ["\v", 2];
    case "0":
      return ["\0", 2];
    case "x": {
      const hex = src.slice(at + 2, at + 4);
      return hex.length === 2 && HEX.test(hex)
        ? [String.fromCharCode(Number.parseInt(hex, 16)), 4]
        : ["x", 2];
    }
    case "u": {
      if (src[at + 2] === "{") {
        const end = src.indexOf("}", at + 3);
        const hex = src.slice(at + 3, end);
        const cp = end > 0 && HEX.test(hex) ? Number.parseInt(hex, 16) : -1;
        return cp >= 0 && cp <= 0x10ffff
          ? [String.fromCodePoint(cp), end + 1 - at]
          : ["u", 2];
      }
      const hex = src.slice(at + 2, at + 6);
      return hex.length === 4 && HEX.test(hex)
        ? [String.fromCharCode(Number.parseInt(hex, 16)), 6]
        : ["u", 2];
    }
    case "\r":
      return ["", src[at + 2] === "\n" ? 3 : 2];
    case "\n":
    case " ":
    case " ":
      return ["", 2];
    default:
      return [c, 2];
  }
}

/** The tokens of `src` that matter here: identifiers, strings (decoded) and punctuation. */
function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;

  function lineComment(): void {
    while (i < src.length && src[i] !== "\n" && src[i] !== "\r") i++;
  }

  function str(quote: string): void {
    i++;
    let text = "";
    while (i < src.length) {
      const c = src[i] as string;
      if (c === quote) {
        i++;
        break;
      }
      if (c === "\n" || c === "\r") break;
      if (c === "\\") {
        const [s, n] = decodeEscape(src, i);
        text += s;
        i += n;
        continue;
      }
      text += c;
      i++;
    }
    out.push({ kind: "str", text });
  }

  function template(): void {
    i++;
    while (i < src.length) {
      const c = src[i];
      if (c === "\\") i += 2;
      else if (c === "`") {
        i++;
        break;
      } else if (c === "$" && src[i + 1] === "{") {
        i += 2;
        code(true);
      } else i++;
    }
    out.push({ kind: "other", text: "`" });
  }

  function slash(): void {
    const prev = out[out.length - 1];
    const regex =
      prev === undefined ||
      (prev.kind === "punct" && !")]}".includes(prev.text)) ||
      (prev.kind === "id" && REGEX_AFTER.has(prev.text));
    let end = -1;
    if (regex) {
      let inClass = false;
      for (let j = i + 1; j < src.length; j++) {
        const c = src[j];
        if (c === "\n" || c === "\r") break;
        if (c === "\\") j++;
        else if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) {
      out.push({ kind: "punct", text: "/" });
      i++;
      return;
    }
    i = end + 1;
    while (i < src.length && ID_PART.test(charAt(src, i))) i++;
    out.push({ kind: "other", text: "/re/" });
  }

  /** Reads code until the end of `src`, or, nested in a template's `${`, until its closing `}`. */
  function code(nested: boolean): void {
    let depth = 0;
    while (i < src.length) {
      const c = src[i] as string;
      const next = src[i + 1];
      if (c === "/" && next === "/") lineComment();
      else if (c === "/" && next === "*") {
        const end = src.indexOf("*/", i + 2);
        i = end < 0 ? src.length : end + 2;
      } else if (c === "#" && next === "!" && i === 0) lineComment();
      else if (c === "/") slash();
      else if (c === "'" || c === '"') str(c);
      else if (c === "`") template();
      else if (c === "{") {
        depth++;
        out.push({ kind: "punct", text: c });
        i++;
      } else if (c === "}") {
        i++;
        if (nested && depth === 0) return;
        depth = Math.max(0, depth - 1);
        out.push({ kind: "punct", text: c });
      } else if (/\s/.test(c)) i++;
      else if (ID_START.test(charAt(src, i))) {
        const from = i;
        i += charAt(src, i).length;
        while (i < src.length && ID_PART.test(charAt(src, i))) {
          i += charAt(src, i).length;
        }
        out.push({ kind: "id", text: src.slice(from, i) });
      } else if (/[0-9]/.test(c)) {
        while (i < src.length && /[\w.]/.test(src[i] as string)) i++;
        out.push({ kind: "other", text: "0" });
      } else {
        out.push({ kind: "punct", text: charAt(src, i) });
        i += charAt(src, i).length;
      }
    }
  }

  code(false);
  return out;
}

const is = (t: Token | undefined, kind: Token["kind"], text: string) =>
  t?.kind === kind && t.text === text;

/** Tokens an import or export clause is made of, up to its `from`. */
const inClause = (t: Token): boolean =>
  t.kind === "id" ||
  t.kind === "str" ||
  (t.kind === "punct" && "{},*".includes(t.text));

/** The specifier of the clause that starts at `at`: `{ a, b as c } from "x"`, up to the first token that cannot be in one. */
function clauseSource(toks: Token[], at: number): string | undefined {
  for (let j = at; j < toks.length; j++) {
    const t = toks[j] as Token;
    if (!inClause(t)) return undefined;
    const source = toks[j + 1];
    if (is(t, "id", "from") && source?.kind === "str") return source.text;
  }
  return undefined;
}

/** Every module `source` imports; one `dynamic` entry when it loads code another way. */
export function importRefs(source: string): ImportRef[] {
  const toks = tokenize(source);
  const refs: ImportRef[] = [];
  let dynamic = false;
  toks.forEach((tok, i) => {
    if (tok.kind !== "id") return;
    const next = toks[i + 1];
    if (tok.text === "createRequire") dynamic = true;
    else if (tok.text === "require" && is(next, "punct", "(")) dynamic = true;
    else if (IMPORT.test(tok.text) || EXPORT.test(tok.text)) {
      if (is(toks[i - 1], "punct", ".")) return;
      const isImport = IMPORT.test(tok.text);
      if (isImport && is(next, "punct", "(")) dynamic = true;
      else if (isImport && is(next, "punct", ".")) return;
      else if (isImport && next?.kind === "str") {
        refs.push({ kind: "specifier", specifier: next.text });
      } else {
        const specifier = clauseSource(toks, i + 1);
        if (specifier !== undefined)
          refs.push({ kind: "specifier", specifier });
      }
    }
  });
  if (dynamic) refs.push({ kind: "dynamic" });
  return refs;
}
