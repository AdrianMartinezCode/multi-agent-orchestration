// Moves files with git and fixes everything that names them (hexagonal plan,
// phase 0):
//   pnpm move-files [--dry-run] src/a.ts=src/core/a.ts [pairs.json]...
// A JSON file holds {"old": "new"} or [["old", "new"], ...]. Per pair it
// refuses when the target exists or the source is missing, then `git mv`, then
// rewrites the relative specifiers that resolve to a moved file (and the
// outgoing ones of a file that moves) in the `.ts`/`.tsx` files of SCAN_DIRS,
// and the repo-relative path strings (`"src/a.ts"`) in `test/` and
// package.json. Only exact file paths, as the repo writes them with `.ts`: a
// specifier without an extension, a directory or an alias is not followed
// (`pnpm typecheck` finds it). The changes stay unstaged; nothing is committed.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { findSpecifiers } from "./lib/specifiers.ts";

export type Pair = [from: string, to: string];
export interface Report {
  moved: Pair[];
  /** Files whose text changed, by the path they have after the move. */
  rewritten: string[];
}

const SCAN_DIRS = [
  "src",
  "test",
  "scripts",
  "agentbus/agents",
  "agentbus/shared",
  "web",
  ".claude/skills",
];
const isCode = (f: string) =>
  /\.tsx?$/.test(f) && SCAN_DIRS.some((d) => f.startsWith(`${d}/`));
const hasPathStrings = (f: string) =>
  f === "package.json" || (f.startsWith("test/") && /\.tsx?$/.test(f));

const clean = (p: string) => posix.normalize(p.replaceAll("\\", "/"));

/** The pairs named by `old=new` arguments and JSON files (read with `read`). */
export function parsePairs(
  args: string[],
  read: (path: string) => string = (p) => readFileSync(p, "utf8"),
): Pair[] {
  const pairs: Pair[] = [];
  for (const arg of args) {
    if (arg.endsWith(".json")) {
      const data: unknown = JSON.parse(read(arg));
      const entries: unknown[] = Array.isArray(data)
        ? data
        : Object.entries(data as object);
      for (const e of entries) {
        if (!Array.isArray(e) || e.length !== 2) {
          throw new Error(`${arg}: expected ["old", "new"] pairs`);
        }
        pairs.push([clean(String(e[0])), clean(String(e[1]))]);
      }
    } else {
      const at = arg.indexOf("=");
      if (at < 1) throw new Error(`expected old=new or a .json file: ${arg}`);
      pairs.push([clean(arg.slice(0, at)), clean(arg.slice(at + 1))]);
    }
  }
  return pairs;
}

function checkPairs(root: string, pairs: Pair[]): void {
  if (pairs.length === 0) throw new Error("no pairs: give old=new or a .json");
  const targets = new Set<string>();
  const sources = new Set<string>();
  for (const [from, to] of pairs) {
    if (from === to) throw new Error(`source and target are the same: ${to}`);
    if (!existsSync(join(root, from))) {
      throw new Error(`source missing: ${from}`);
    }
    if (statSync(join(root, from)).isDirectory()) {
      throw new Error(`source is a folder: ${from}`);
    }
    if (sources.has(from)) throw new Error(`source listed twice: ${from}`);
    sources.add(from);
    try {
      execFileSync("git", ["ls-files", "--error-unmatch", "--", from], {
        cwd: root,
        stdio: "pipe",
      });
    } catch {
      throw new Error(`source not tracked by git: ${from}`);
    }
    if (existsSync(join(root, to))) throw new Error(`target exists: ${to}`);
    if (targets.has(to)) throw new Error(`two files to ${to}`);
    targets.add(to);
  }
}

/** `file` with its relative specifiers rewritten for a file now at `newFile`. */
function rewriteSpecifiers(
  file: string,
  newFile: string,
  source: string,
  moved: Map<string, string>,
): string {
  let out = source;
  for (const s of findSpecifiers(source).reverse()) {
    if (!s.spec.startsWith(".")) continue;
    const target = posix.join(posix.dirname(file), s.spec);
    const newTarget = moved.get(target) ?? target;
    if (newTarget === target && newFile === file) continue;
    let next = posix.relative(posix.dirname(newFile), newTarget) || ".";
    if (!next.startsWith(".")) next = `./${next}`;
    if (next !== s.spec) out = out.slice(0, s.start) + next + out.slice(s.end);
  }
  return out;
}

/** `source` with each moved path string (not part of a longer path) renamed. */
function rewritePathStrings(source: string, moved: Map<string, string>) {
  const alt = [...moved.keys()]
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const re = new RegExp(`(?<![\\w./-])(?:${alt})(?![\\w/-])`, "g");
  return source.replace(re, (p) => moved.get(p) ?? p);
}

/** Moves `pairs` in the git repo at `root`; with `dryRun` only reports. */
export function moveFiles(
  root: string,
  pairs: Pair[],
  options: { dryRun?: boolean } = {},
): Report {
  checkPairs(root, pairs);
  const moved = new Map(pairs);
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  const rewrites = new Map<string, string>();
  for (const file of listed.split("\0")) {
    const code = isCode(file);
    if (!code && !hasPathStrings(file)) continue;
    if (!existsSync(join(root, file))) continue; // deleted, not yet unstaged
    const newFile = moved.get(file) ?? file;
    const source = readFileSync(join(root, file), "utf8");
    let text = code ? rewriteSpecifiers(file, newFile, source, moved) : source;
    if (hasPathStrings(file)) text = rewritePathStrings(text, moved);
    if (text !== source) rewrites.set(newFile, text);
  }
  if (!options.dryRun) {
    for (const [from, to] of pairs) {
      mkdirSync(dirname(join(root, to)), { recursive: true });
      execFileSync("git", ["mv", from, to], { cwd: root, stdio: "pipe" });
    }
    for (const [file, text] of rewrites) {
      writeFileSync(join(root, file), text);
    }
  }
  return { moved: pairs, rewritten: [...rewrites.keys()].sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  try {
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();
    const pairs = parsePairs(args.filter((a) => a !== "--dry-run"));
    const report = moveFiles(root, pairs, { dryRun });
    const verb = dryRun ? "would move" : "moved";
    for (const [from, to] of report.moved)
      console.log(`${verb} ${from} -> ${to}`);
    console.log(
      `${dryRun ? "would rewrite" : "rewrote"} ${report.rewritten.length} files`,
    );
    for (const f of report.rewritten) console.log(`  ${f}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
