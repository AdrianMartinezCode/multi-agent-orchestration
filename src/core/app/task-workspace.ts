// The repo a turn works on: its task's folder (ADR 0073), else the agent's
// default workspace (ADR 0024, 0051). Used by the Claude runner to pick the
// worktree and by memory to name the project.

import type { Repositories } from "../../ports/store/store.ts";
import { taskIdOf } from "../domain/task.ts";
import type { AgentSpec } from "../domain/types.ts";

/** The repo a turn of `spec` in `thread` works on, or null when it has none. */
export function workspaceOf(
  store: Pick<Repositories, "tasks">,
  spec: Pick<AgentSpec, "id" | "workspace">,
  thread: string,
): { repo: string; ownWorktree: boolean } | null {
  const id = taskIdOf(thread);
  const task = id ? store.tasks.get(id) : null;
  if (task?.workspace && task.agent === spec.id) {
    return { repo: task.workspace, ownWorktree: true };
  }
  return spec.workspace ? { repo: spec.workspace, ownWorktree: false } : null;
}
