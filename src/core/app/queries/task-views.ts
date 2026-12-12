// What callers read of tasks (ADR 0090): one shape for outside sessions
// (`/mcp/external`) and agents (their `get_task` and `list_tasks` tools).

import { registry } from "../../../features/registry.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import type { Caller, Task } from "../../../ports/store/task.ts";
import { isFinal } from "../../domain/task.ts";
import type { TaskServiceDeps } from "../task-service.ts";
import { taskRelation } from "../tasks.ts";

/** A task as a caller sees it: no internal thread or reply routing. */
export const shownTask = (t: Task) => ({
  task_id: t.id,
  agent: t.agent,
  state: t.state,
  requested_by: t.requestedBy,
  ...(t.team && { team: t.team }),
  ...(t.result !== undefined && { result: t.result }),
  ...(t.error !== undefined && { error: t.error }),
  cost_usd: t.costUsd,
  ...(t.parentTaskId && { parent_task_id: t.parentTaskId }),
  created_at: t.createdAt,
  updated_at: t.updatedAt,
});

/** A line of a listing: no result text, which can be long. */
export const taskLine = (t: Task) => ({
  task_id: t.id,
  agent: t.agent,
  state: t.state,
  requested_by: t.requestedBy,
  ...(t.team && { team: t.team }),
  ...(t.parentTaskId && { parent_task_id: t.parentTaskId }),
  cost_usd: t.costUsd,
  updated_at: t.updatedAt,
});

/** The tasks a task created, oldest first. */
export const subtasksOf = (store: Pick<Repositories, "tasks">, id: string) =>
  store.tasks.children(id).map(taskLine);

/** What features show for a task in `get_task` (ADR 0128), merged in load order. */
export const featureTaskView = (
  deps: TaskServiceDeps,
  caller: Caller,
  taskId: string,
): Record<string, unknown> =>
  Object.assign(
    {},
    ...registry.externalParts.map(
      (p) => p.taskView?.(deps, caller, taskId) ?? {},
    ),
  );

/** How many tasks a listing looks at. */
const LIST_LIMIT = 500;

/**
 * Tasks newest first: the caller's own and every task below them, or with
 * `all` every task. `open` (the default) leaves out final ones.
 */
export function listTasks(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  opts: { all?: boolean; open?: boolean } = {},
) {
  const open = opts.open ?? true;
  return store.tasks
    .list({ limit: LIST_LIMIT })
    .filter((t) => !open || !isFinal(t.state))
    .filter((t) => opts.all || taskRelation(store, t.id, caller) !== "other")
    .map(taskLine);
}
