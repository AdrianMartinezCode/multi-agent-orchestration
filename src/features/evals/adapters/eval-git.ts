// The git reads of a suite run (ADR 0162 §2, §4): which commit the cases come
// from, and what a trial's agent changed.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import type { EvalGit } from "../ports/runner.ts";

const run = promisify(execFile);

/** A ref we hand to git: no leading `-`, no spaces, no range (`..`), no pathspec colon. */
const SAFE_REF = /^[A-Za-z0-9_][A-Za-z0-9_./~^@-]*$/;

/** Whether `ref` may be handed to git: a name or sha, never an option, a range or a pathspec. */
export const isSafeRef = (ref: string): boolean =>
  SAFE_REF.test(ref) && !ref.includes("..");

/** The commit and tree `ref` names in the repo of `dir`; null for an unsafe or unknown ref. */
export function resolveRef(
  dir: string,
  ref: string,
): { sha: string; tree: string } | null {
  if (!isSafeRef(ref)) return null;
  try {
    const rev = (spec: string) =>
      execFileSync(
        "git",
        ["-C", dir, "rev-parse", "--verify", "--quiet", spec],
        {
          encoding: "utf8",
          stdio: "pipe",
        },
      ).trim();
    const sha = rev(`${ref}^{commit}`);
    return sha === "" ? null : { sha, tree: rev(`${sha}^{tree}`) };
  } catch {
    return null;
  }
}

export class GitEvalGit implements EvalGit {
  version(dir: string): {
    sha: string | null;
    tree: string | null;
    dirty: boolean;
  } {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    try {
      const sha = git("rev-parse", "HEAD");
      const tree = git("rev-parse", "HEAD^{tree}");
      const dirty = git("status", "--porcelain", "--", ".") !== "";
      return sha === ""
        ? { sha: null, tree: null, dirty }
        : { sha, tree: tree === "" ? null : tree, dirty };
    } catch {
      return { sha: null, tree: null, dirty: false };
    }
  }

  async changedFiles(dir: string, baseSha: string): Promise<string[]> {
    // With -z git ends each name with NUL and quotes none, such as non-ASCII ones.
    const git = async (...args: string[]) =>
      (await run("git", ["-C", dir, ...args], { encoding: "utf8" })).stdout
        .split("\0")
        .filter((l) => l !== "");
    // The tree against the base catches commits and edits; untracked files are apart.
    // --no-renames lists a moved file's old path too, so files_within sees both.
    const tracked = await git(
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      baseSha,
    );
    const untracked = await git(
      "ls-files",
      "-z",
      "--others",
      "--exclude-standard",
    );
    return [...new Set([...tracked, ...untracked])].sort();
  }
}
