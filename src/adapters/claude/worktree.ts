import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AgentId } from "../../core/domain/types.ts";

export const git = (cwd: string, args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** Separates agent and thread in an instance worktree's name (ADR 0051); agent ids never hold it. */
const AT = "@";

/** A thread id that can name a folder and a branch: letters, digits, `_` and `-`. */
const SAFE_THREAD = /^[A-Za-z0-9][\w-]{0,63}$/;

/**
 * A task's thread `task:<id>` (ADR 0065) names its worktree `task@<id>`:
 * other thread ids never hold `@`, so the name reads back unambiguously.
 */
const TASK_THREAD = "task:";
const TASK_NAME = `task${AT}`;

/** The thread's part of a worktree name, or null when it cannot name one. */
function threadPart(thread: string): string | null {
  if (SAFE_THREAD.test(thread)) return thread;
  const id = thread.startsWith(TASK_THREAD)
    ? thread.slice(TASK_THREAD.length)
    : null;
  return id !== null && SAFE_THREAD.test(id) ? `${TASK_NAME}${id}` : null;
}

/** Where a worktree lives and which branch it is on. */
export type WorktreeName = { folder: string; branch: string };

/**
 * The worktree of an agent (ADR 0024), or of one instance of it when
 * `thread` is given (ADR 0051): `<agent>@<thread>` on `agent/<agent>@<thread>`,
 * next to (not inside) the agent's own, so its branch never clashes with
 * `agent/<agent>`.
 */
export function worktreeName(agent: AgentId, thread?: string): WorktreeName {
  if (thread === undefined) {
    return { folder: agent, branch: `agent/${agent}` };
  }
  const part = threadPart(thread);
  if (part === null) {
    throw new Error(
      `thread id '${thread}' cannot name a worktree (letters, digits, _ and - only)`,
    );
  }
  const name = `${agent}${AT}${part}`;
  return { folder: name, branch: `agent/${name}` };
}

/**
 * The agent's own git worktree (ADR 0024), or the instance's for an
 * instantiated agent's thread (ADR 0051), created from `workspace` on first
 * use and reused after. Throws when `workspace` is not a git repo or the
 * thread id is not safe.
 */
export function ensureWorktree(
  agent: AgentId,
  workspace: string,
  worktreesDir: string,
  thread?: string,
): string {
  const { folder, branch } = worktreeName(agent, thread);
  const path = resolve(join(worktreesDir, folder));
  if (existsSync(join(path, ".git"))) return path;
  try {
    git(workspace, ["rev-parse", "--git-dir"]);
  } catch {
    throw new Error(`workspace ${workspace} is not a git repository`);
  }
  const exists = git(workspace, ["branch", "--list", branch]) !== "";
  git(workspace, [
    "worktree",
    "add",
    path,
    ...(exists ? [branch] : ["-b", branch]),
  ]);
  return path;
}

/** The instance worktrees in `worktreesDir`, from their folder names. */
export function instanceWorktrees(
  worktreesDir: string,
): { agent: AgentId; thread: string; path: string; branch: string }[] {
  if (!existsSync(worktreesDir)) return [];
  return readdirSync(worktreesDir, { withFileTypes: true }).flatMap((e) => {
    const at = e.name.indexOf(AT);
    if (!e.isDirectory() || at <= 0) return [];
    const agent = e.name.slice(0, at);
    const part = e.name.slice(at + 1);
    const thread = part.startsWith(TASK_NAME)
      ? `${TASK_THREAD}${part.slice(TASK_NAME.length)}`
      : part;
    return [
      {
        agent,
        thread,
        path: resolve(join(worktreesDir, e.name)),
        branch: `agent/${e.name}`,
      },
    ];
  });
}
