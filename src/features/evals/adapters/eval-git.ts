// The git reads of a suite run (ADR 0162 §2, §4): which commit a target is at,
// and what a trial's agent changed.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import type { EvalGit } from "../ports/runner.ts";

const run = promisify(execFile);

export class GitEvalGit implements EvalGit {
  version(dir: string): { sha: string | null; dirty: boolean } {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    try {
      const sha = git("log", "-1", "--format=%H", "--", ".");
      const dirty = git("status", "--porcelain", "--", ".") !== "";
      return { sha: sha === "" ? null : sha, dirty };
    } catch {
      return { sha: null, dirty: false };
    }
  }

  async changedFiles(dir: string, baseSha: string): Promise<string[]> {
    const git = async (...args: string[]) =>
      (await run("git", ["-C", dir, ...args], { encoding: "utf8" })).stdout
        .split("\n")
        .filter((l) => l !== "");
    // The tree against the base catches commits and edits; untracked files are apart.
    // --no-renames lists a moved file's old path too, so files_within sees both.
    const tracked = await git("diff", "--name-only", "--no-renames", baseSha);
    const untracked = await git("ls-files", "--others", "--exclude-standard");
    return [...new Set([...tracked, ...untracked])].sort();
  }
}
