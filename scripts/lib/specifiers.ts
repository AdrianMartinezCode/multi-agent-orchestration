// Finds the module specifiers in a source file, for scripts/move-files.ts and
// test/layers.test.ts, so both agree on what an import is. Static string
// literals only: `import … from "x"`, `import "x"`, `export … from "x"`,
// `import("x")`, `vi.mock("x")` (and its siblings) and
// `new URL("x", import.meta.url)`. It CANNOT see computed specifiers (a
// template literal or a variable), `require`, or paths built at runtime.
// It reads text, not syntax: a specifier inside a string literal that is not a
// comment is found too (a fixture holding source code, for instance).

const SPECIFIER =
  /\b(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*[,)]|\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*(?:<[^>]*>)?\s*\(\s*["']([^"']+)["']|\bnew URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url/dg;

export interface Specifier {
  spec: string;
  /** Offsets of the specifier text itself, quotes excluded. */
  start: number;
  end: number;
}

const blank = (text: string) => text.replace(/[^\n]/g, " ");

/** `source` with comments turned into spaces, so offsets stay the same. */
export function maskComments(source: string): string {
  return source
    .replace(
      /(^|[\s;{}(),])(\/\*[\s\S]*?\*\/)/g,
      (_, pre: string, c: string) => pre + blank(c),
    )
    .replace(
      /(^|[^:"'`\\])(\/\/[^\n]*)/g,
      (_, pre: string, c: string) => pre + blank(c),
    );
}

/** Every specifier in `source`, in order, comments excluded. */
export function findSpecifiers(source: string): Specifier[] {
  const out: Specifier[] = [];
  for (const m of maskComments(source).matchAll(SPECIFIER)) {
    const group = [1, 2, 3, 4, 5].find((g) => m[g] !== undefined);
    const range = group === undefined ? undefined : m.indices?.[group];
    if (!range) continue;
    out.push({
      spec: source.slice(range[0], range[1]).replaceAll("\\", "/"),
      start: range[0],
      end: range[1],
    });
  }
  return out;
}
