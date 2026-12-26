// What a Grep or Glob could reach of the outside callers' saved tokens
// (data/externals, ADR 0094, 0195): `tokens_below/2` when the folder it
// searches holds them, with `search_glob/1` for each of its glob patterns.
// The rules decide.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Fact } from "./engine.ts";

/** `path` with its symlinks resolved, as far as it exists. */
export function realPrefix(path: string): string {
  const tail: string[] = [];
  let head = path;
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return existsSync(head) ? join(realpathSync(head), ...tail) : path;
}

/** The token folder below `dir`: a project's, or the server's own. */
function tokensBelow(dir: string): string | undefined {
  const project = join(dir, "data", "externals");
  if (existsSync(project)) return project;
  const data = join(dir, "externals");
  if (basename(dir) === "data" && existsSync(data)) return data;
  // The server saves them under its own folder (`bridge-command.ts`).
  const own = realPrefix(resolve("data", "externals"));
  const under = own.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`);
  return under && existsSync(own) ? own : undefined;
}

const lines = (file: string): string[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .map((l) => l.trim())
    : [];

/**
 * Whether ripgrep's ignore rules keep the project's `data/` out of a search
 * from `dir`: its repo ignores it, nothing there brings it back, and `dir` is
 * not inside the repo's own `data/`.
 */
function ignored(tokens: string, dir: string): boolean {
  const repo = dirname(dirname(tokens));
  if (dir.startsWith(`${repo}${sep}`) || !existsSync(join(repo, ".git"))) {
    return false;
  }
  const back = [".gitignore", ".ignore", ".rgignore"]
    .flatMap((f) => lines(join(repo, f)))
    .some((l) => l.startsWith("!") && /data|externals|token/.test(l));
  return (
    !back &&
    lines(join(repo, ".gitignore")).some((l) =>
      /^\/?data(\/(\*{1,2})?)?$/.test(l),
    )
  );
}

/** `{a,b}` as one pattern per choice; past 100 the braces stay. */
function braces(glob: string, out: string[] = []): string[] {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m || out.length >= 100) {
    out.push(glob);
    return out;
  }
  for (const choice of (m[1] ?? "").split(",")) {
    const next =
      glob.slice(0, m.index) + choice + glob.slice(m.index + m[0].length);
    braces(next, out);
  }
  return out;
}

/** Grep's `glob` as Claude Code passes it on: one `--glob` per word or comma part. */
const grepGlobs = (glob: string): string[] =>
  glob
    .split(/\s+/)
    .flatMap((w) => (/\{.*\}/.test(w) ? [w] : w.split(",")))
    // A negated glob only takes files away.
    .filter((w) => w !== "" && !w.startsWith("!"));

/** A Glob pattern as the folder it starts in and the rest. */
function splitPattern(pattern: string): [string, string] {
  const parts = pattern.split("/");
  const at = parts.findIndex((p) => /[*?[\]{}\\]/.test(p));
  const cut = at === -1 ? parts.length - 1 : at;
  const head = parts.slice(0, cut).join("/");
  return [
    head || (pattern.startsWith("/") ? "/" : "."),
    parts.slice(cut).join("/"),
  ];
}

export function searchFacts(
  tool: string,
  args: Record<string, unknown>,
  workdir: string | undefined,
): Fact[] {
  if (tool !== "Grep" && tool !== "Glob") return [];
  const path = typeof args.path === "string" && args.path ? args.path : ".";
  const text = tool === "Grep" ? args.glob : args.pattern;
  const glob = typeof text === "string" ? text : "";
  const [start, rest] = tool === "Glob" ? splitPattern(glob) : [".", ""];
  const from = resolve(workdir ?? ".", path, start);
  const dir = realPrefix(from);
  const tokens = tokensBelow(dir);
  if (!tokens) return [];
  const globs = tool === "Grep" ? grepGlobs(glob) : [rest];
  return [
    {
      name: "tokens_below",
      args: [
        relative(dir, tokens).split(sep)[0] ?? "",
        ignored(tokens, dir) ? "ignored" : "open",
      ],
    },
    ...globs
      .flatMap((g) => braces(g))
      .map((g) => ({ name: "search_glob", args: [g] })),
  ];
}
