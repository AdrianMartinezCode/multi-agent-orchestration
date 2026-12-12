import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { workspaceOf } from "../../core/app/task-workspace.ts";
import { taskIdOf } from "../../core/domain/task.ts";
import type { AgentId, AgentSpec } from "../../core/domain/types.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { loadAgents } from "../definitions/agents.ts";
import { git, instanceWorktrees } from "../git/worktree.ts";

/** `data/worktrees` next to the agents folder, as the runner uses it. */
export const defaultWorktreesDir = (agentsDir: string) =>
  join(dirname(resolve(agentsDir)), "data", "worktrees");

/** One instance worktree of an instantiated Claude agent (ADR 0051). */
export type InstanceInfo = {
  agent: AgentId;
  thread: string;
  /** Relative to the worktrees folder. */
  folder: string;
  path: string;
  branch: string;
  /** Commits on the branch that the workspace's checked-out branch lacks; null if unknown. */
  ahead: number | null;
  /** Uncommitted changes in the worktree. */
  dirty: boolean;
  /** Messages to the agent in the thread that are queued or claimed. */
  pending: number;
  /** A turn of this instance runs now (a claimed message). */
  running: boolean;
  /** The agent's workspace repo, or null when the agent no longer loads. */
  workspace: string | null;
  /**
   * The thread's task failed after a turn timeout or a stall: the worktree may
   * hold the only copy of what the agent got done, so it is not pruned
   * (ADR 0116, 0117).
   */
  kept: boolean;
};

/** Whether the thread's task is failed and has a `run.timeout` or `run.stalled` event. */
function keptAfterTimeout(
  store: Pick<Repositories, "tasks">,
  thread: string,
): boolean {
  const id = taskIdOf(thread);
  const task = id ? store.tasks.get(id) : null;
  return (
    task?.state === "failed" &&
    (store.tasks.eventsOfType(task.id, "run.timeout").length > 0 ||
      store.tasks.eventsOfType(task.id, "run.stalled").length > 0)
  );
}

const tryGit = (cwd: string, args: string[]): string | null => {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
};

/** Every instance worktree, with what it holds and whether its thread has work. */
export function listInstances(deps: {
  store: Pick<Repositories, "tasks"> & Pick<ThreadQueries, "threadMessages">;
  agentsDir: string;
  worktreesDir: string;
  /** Only this agent's instances. */
  agent?: AgentId;
  /** Where agents' notes live (ADR 0125). */
  memoryRoot?: string;
}): InstanceInfo[] {
  const specs = new Map<string, AgentSpec>();
  for (const a of loadAgents(deps.agentsDir, deps.memoryRoot)) {
    try {
      const spec = a.load();
      specs.set(spec.id, spec);
    } catch {
      // A broken agent.md: its instances show with an unknown workspace.
    }
  }
  const all = instanceWorktrees(deps.worktreesDir);
  const chosen = deps.agent ? all.filter((w) => w.agent === deps.agent) : all;
  return chosen.map((w) => {
    // The task's repo when it named one (ADR 0073), else the agent's default.
    const spec = specs.get(w.agent);
    const workspace = spec
      ? (workspaceOf(deps.store, spec, w.thread)?.repo ?? null)
      : null;
    const ahead =
      workspace === null
        ? null
        : tryGit(workspace, ["rev-list", "--count", `HEAD..${w.branch}`]);
    const status = existsSync(w.path)
      ? tryGit(w.path, ["status", "--porcelain"])
      : "";
    const mine = deps.store
      .threadMessages(w.thread)
      .filter((m) => m.to === w.agent);
    return {
      ...w,
      folder: relative(deps.worktreesDir, w.path),
      ahead: ahead === null ? null : Number(ahead),
      // A worktree git cannot read counts as dirty: never prune it blind.
      dirty: status === null || status !== "",
      pending: mine.filter(
        (m) => m.status === "queued" || m.status === "claimed",
      ).length,
      running: mine.some((m) => m.status === "claimed"),
      workspace,
      kept: keptAfterTimeout(deps.store, w.thread),
    };
  });
}

/** Safe to remove: no work waiting, nothing uncommitted, no commits to lose, not kept. */
export const prunable = (i: InstanceInfo) =>
  i.workspace !== null &&
  i.pending === 0 &&
  !i.dirty &&
  i.ahead === 0 &&
  !i.kept;

/** Removes an instance's worktree and its branch (which holds nothing new). */
export function removeInstance(i: InstanceInfo): void {
  if (!prunable(i) || i.workspace === null) {
    throw new Error(`instance ${i.folder} is not safe to remove`);
  }
  git(i.workspace, ["worktree", "remove", i.path]);
  git(i.workspace, ["branch", "-d", i.branch]);
}
