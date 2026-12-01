import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentId } from "../types.ts";

const git = (cwd: string, args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/**
 * The agent's own git worktree (ADR 0024): `<worktreesDir>/<agent>` on branch
 * `agent/<agent>`, created from `workspace` on first use and reused after.
 * Throws when `workspace` is not a git repo.
 */
export function ensureWorktree(
  agent: AgentId,
  workspace: string,
  worktreesDir: string,
): string {
  const path = resolve(join(worktreesDir, agent));
  if (existsSync(join(path, ".git"))) return path;
  try {
    git(workspace, ["rev-parse", "--git-dir"]);
  } catch {
    throw new Error(`workspace ${workspace} is not a git repository`);
  }
  const branch = `agent/${agent}`;
  const exists = git(workspace, ["branch", "--list", branch]) !== "";
  git(workspace, [
    "worktree",
    "add",
    path,
    ...(exists ? [branch] : ["-b", branch]),
  ]);
  return path;
}
