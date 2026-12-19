// What the delegation guards (ADR 0067) need from the store, computed before
// a decision: the parent chain, open tasks and budget left. Prolog decides.
import type { Definitions } from "../../ports/definitions.ts";
import type { TaskFacts } from "../../ports/gate.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { Caller, Task } from "../../ports/store/task.ts";
import type { Workspace } from "../../ports/workspace.ts";
import { isFinal, taskIdOf } from "../domain/task.ts";
import type { Action, AgentSpec } from "../domain/types.ts";

/** What the parent task still has to give: budget minus cost minus what open children hold. */
export function budgetLeft(
  store: Pick<Repositories, "tasks">,
  parent: Task,
): number | undefined {
  if (parent.budgetUsd === undefined) return undefined;
  const held = store.tasks
    .children(parent.id)
    .filter((c) => !isFinal(c.state) && c.budgetUsd !== undefined)
    .reduce((sum, c) => sum + Math.max(0, (c.budgetUsd ?? 0) - c.costUsd), 0);
  return parent.budgetUsd - parent.costUsd - held;
}

/** Facts for a `create_task` by `caller`, acting from `thread` (none for outside callers). */
export function taskFacts(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  thread?: string,
): TaskFacts {
  const parentId = thread === undefined ? null : taskIdOf(thread);
  const chain = parentId ? store.tasks.chain(parentId) : [];
  const parent = chain[0];
  const left = parent && budgetLeft(store, parent);
  return {
    depth: chain.length,
    chainAgents: [...new Set(chain.flatMap((t) => [t.agent, t.requestedBy]))],
    openTasks: store.tasks.openCount(caller),
    ...(left !== undefined && { budgetLeft: left }),
    ...(parent?.workspace && { workspace: parent.workspace }),
  };
}

/**
 * The workspace an agent acts in (ADR 0163): its current task's, or the
 * agent's default workspace when the task names none. A turn outside any
 * task has none.
 */
export function actingWorkspace(
  store: Pick<Repositories, "tasks">,
  thread: string,
  spec: Pick<AgentSpec, "workspace">,
): string | undefined {
  const id = taskIdOf(thread);
  const task = id ? store.tasks.get(id) : null;
  if (!task) return undefined;
  return task.workspace ?? spec.workspace;
}

/**
 * What a task recorded about plugins (ADR 0161): the checkouts an approved
 * `land_plugin` landed and the plugins `register_plugin` added. Empty lists
 * are left out.
 */
export function pluginMarks(
  store: Pick<Repositories, "tasks">,
  taskId: string,
): Pick<TaskFacts, "landedCheckouts" | "registeredPlugins"> {
  const landed = store.tasks
    .eventsOfType(taskId, "plugin.landed")
    .map((e) => String(e.data.checkout));
  const registered = store.tasks
    .eventsOfType(taskId, "plugin.registered")
    .map((e) => String(e.data.plugin));
  return {
    ...(landed.length > 0 && { landedCheckouts: landed }),
    ...(registered.length > 0 && { registeredPlugins: registered }),
  };
}

/** The spec of another agent in the same folder, or null if it does not load. */
export function siblingSpec(defs: Definitions, id: string): AgentSpec | null {
  return defs.spec(id);
}

/** A new task's budget: the smaller of the target's cap and what the parent has left. */
export function newTaskBudget(
  target: AgentSpec | null,
  facts: TaskFacts,
): number | undefined {
  const limits = [target?.maxBudgetUsd, facts.budgetLeft].filter(
    (n): n is number => n !== undefined,
  );
  return limits.length > 0 ? Math.max(0, Math.min(...limits)) : undefined;
}

/** Whether the task a message belongs to has spent its budget. */
export function overBudget(
  store: Pick<Repositories, "tasks">,
  thread: string,
): boolean {
  const id = taskIdOf(thread);
  const task = id ? store.tasks.get(id) : null;
  return task?.budgetUsd !== undefined && task.costUsd >= task.budgetUsd;
}

type CreateTask = Extract<Action, { kind: "create_task" }>;

/**
 * The `create_task` with its workspace normalised to a repo's top (ADR 0073),
 * or why it cannot be. An agent that does not load is left to the gate.
 */
export function withTaskWorkspace(
  workspace: Workspace,
  defs: Definitions,
  action: CreateTask,
): { action: CreateTask } | { error: string } {
  const target = siblingSpec(defs, action.agent);
  if (!target) return { action };
  const ws = workspace.taskWorkspace(
    defs.root.repoDir,
    target,
    action.workspace,
  );
  if ("error" in ws) return ws;
  const { workspace: _, ...rest } = action;
  return { action: { ...rest, ...ws } };
}
