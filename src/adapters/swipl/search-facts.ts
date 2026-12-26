// What a Grep or Glob could reach of the outside callers' saved tokens
// (data/externals, ADR 0094, 0195): `tokens_below/2` when the folder it
// searches holds them, or could through a mount below it, with `search_glob/1`
// for each of its glob patterns. And `real_path/1` when the folder a search or
// a list opens is a data folder under another name. The rules decide.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Fact } from "./engine.ts";
import { onDisk, toolPath } from "./tool-path.ts";

/** What the system says of folders; a test passes its own, as it cannot mount. */
export interface Disk {
  /** The same for every name of one folder: its device and inode. */
  identity: (path: string) => string | undefined;
  /** Where something is mounted. */
  mounts: () => string[];
}

const lines = (file: string): string[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .map((l) => l.trim())
    : [];

const DISK: Disk = {
  identity(path) {
    try {
      const { dev, ino } = statSync(path, { bigint: true });
      return `${dev}:${ino}`;
    } catch {
      return undefined;
    }
  },
  // The second field of a line, with a space and the like written as \040.
  mounts: () =>
    lines("/proc/self/mounts").flatMap((line) => {
      const at = line.split(" ")[1];
      if (!at) return [];
      return at.replace(/\\([0-7]{3})/g, (_, code) =>
        String.fromCharCode(Number.parseInt(code, 8)),
      );
    }),
};

/** Whether `path` is `folder` or below it. */
const within = (path: string, folder: string): boolean =>
  path === folder ||
  path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

/** The token folder below `dir`, as seen from it: a project's, or the server's own. */
function tokensBelow(dir: string, disk: Disk): string | undefined {
  const project = join(dir, "data", "externals");
  if (existsSync(project)) return project;
  const data = join(dir, "externals");
  if (basename(dir) === "data" && existsSync(data)) return data;
  // The server saves them under its own folder (`bridge-command.ts`).
  const saved = resolve("data", "externals");
  const own = onDisk(saved) ?? saved;
  const id = disk.identity(dir);
  if (id === undefined || !existsSync(own)) return undefined;
  // `dir` is above them when it is one of their parents, by whatever name.
  for (let at = own; at !== dirname(at); ) {
    at = dirname(at);
    if (disk.identity(at) === id) return join(dir, relative(at, own));
  }
  return undefined;
}

/**
 * The data folder that `dir` is another name of: one the workspace is inside,
 * or its own when it is no worktree, as `lib/eval_holdout.pl` tells them.
 */
function dataNamed(dir: string, work: string, disk: Disk): string | undefined {
  const parts = work.split(sep);
  const folders = parts.flatMap((part, i) =>
    part === "data" && i < parts.length - 1
      ? [parts.slice(0, i + 1).join(sep)]
      : [],
  );
  if (!work.includes(`${sep}data${sep}worktrees${sep}`)) {
    folders.push(join(work, "data"));
  }
  const id = disk.identity(dir);
  if (id === undefined) return undefined;
  return folders.find((f) => f !== dir && disk.identity(f) === id);
}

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
  disk: Disk = DISK,
): Fact[] {
  if (tool !== "Grep" && tool !== "Glob" && tool !== "LS") return [];
  const path = typeof args.path === "string" && args.path ? args.path : ".";
  const text = tool === "Grep" ? args.glob : args.pattern;
  const glob = typeof text === "string" ? text : "";
  const [start, rest] = tool === "Glob" ? splitPattern(glob) : [".", ""];
  const cwd = workdir ?? process.cwd();
  // An absolute pattern starts its own search; a path that is not certain is
  // denied by path_unresolved/0.
  const base = /^\s*[/~]/.test(start) ? undefined : toolPath(path, cwd);
  const from = base ? `${base.path}/${start}` : start;
  const dir = toolPath(from, cwd)?.real;
  if (dir === undefined) return [];
  const work = workdir ? onDisk(resolve(workdir)) : undefined;
  const named = work ? dataNamed(dir, work, disk) : undefined;
  const facts: Fact[] = named ? [{ name: "real_path", args: [named] }] : [];
  // A list only names what is in the folder itself.
  if (tool === "LS") return facts;
  // A mount below may show any folder under any name, so then the way to the
  // tokens is not told (''), unless the search stays in the agent's worktree.
  const mounted =
    !(work && within(dir, work)) &&
    disk.mounts().some((m) => m !== dir && within(m, dir));
  const tokens = mounted ? undefined : tokensBelow(dir, disk);
  if (!mounted && !tokens) return facts;
  const globs = tool === "Grep" ? grepGlobs(glob) : [rest];
  return [
    ...facts,
    {
      name: "tokens_below",
      args: [
        tokens ? (relative(dir, tokens).split(sep)[0] ?? "") : "",
        tokens && ignored(tokens, dir) ? "ignored" : "open",
      ],
    },
    ...globs
      .flatMap((g) => braces(g))
      .map((g) => ({ name: "search_glob", args: [g] })),
  ];
}
