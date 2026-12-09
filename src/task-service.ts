// Task actions for callers outside a turn: outside Claude sessions through
// `/mcp/external` (ADR 0066), and later the page. Agents use the same ops
// through their tools (src/act.ts); both end in `applyTaskOps`.
import { setTimeout as sleep } from "node:timers/promises";
import { resolveTarget } from "./address.ts";
import { loadSpecs } from "./agent.ts";
import type { CancelRegistry } from "./cancel.ts";
import { emitCancelled } from "./dismiss.ts";
import type { EventBus } from "./events.ts";
import { describeDecision, type Gate, type TaskFacts } from "./gate.ts";
import { agentExists } from "./post.ts";
import {
  type Caller,
  isFinal,
  newTaskId,
  type Task,
  type TaskEvent,
  type TaskEventType,
} from "./store/tasks.ts";
import type { Store } from "./store.ts";
import {
  newTaskBudget,
  siblingSpec,
  taskFacts,
  withTaskWorkspace,
} from "./task-guards.ts";
import { listTasks as listTaskLines } from "./task-views.ts";
import {
  applyTaskOps,
  replyVia,
  type TaskOp,
  taskActionError,
  taskRelation,
} from "./tasks.ts";
import type { Action, AgentId, AgentSpec, TeamId, TeamRole } from "./types.ts";

export type TaskServiceDeps = {
  store: Store;
  gate: Gate;
  agentsDir: string;
  events?: EventBus;
  /** Running turns, so a cancel stops them (ADR 0058). */
  cancels?: CancelRegistry;
  /** How often a wait looks at the store; 250 ms by default. */
  pollMs?: number;
};

export class TaskError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "denied" | "bad_request",
  ) {
    super(message);
  }
}

/** The events an outside watcher gets; tool calls and run starts stay on the page. */
export const MILESTONES: readonly TaskEventType[] = [
  "task.state",
  "subagent.started",
  "subagent.done",
  "run.done",
  "run.timeout",
];

/** Longest a tool call waits, so it never outlives an MCP client's timeout. */
export const MAX_WAIT_SECONDS = 30;

const clampWait = (s: number | undefined, fallback: number) =>
  Math.max(0, Math.min(MAX_WAIT_SECONDS, s ?? fallback));

/** Checks the action with the gate as `caller`, audits it, and throws unless allowed. */
async function gated(
  deps: TaskServiceDeps,
  caller: Caller,
  action: Action,
  task?: TaskFacts,
  team?: TeamId,
): Promise<void> {
  const result = await deps.gate({
    agent: caller,
    action,
    ...(task && { task }),
    ...(team && { team }),
  });
  const { kind, ...args } = action;
  deps.store.audit({
    agent: caller,
    action: kind,
    args,
    decision: result.decision,
    rule: result.rule,
  });
  if (result.decision !== "allow") {
    throw new TaskError(describeDecision(result), "denied");
  }
}

/** Applies ops in one transaction and announces what they queued and cancelled. */
function apply(deps: TaskServiceDeps, ops: TaskOp[]): void {
  const { queued, cancelled } = deps.store.transaction(() =>
    applyTaskOps(deps.store, ops),
  );
  emitCancelled(deps, cancelled);
  for (const message of queued) {
    deps.events?.emit({ type: "message_queued", message });
  }
}

/** Throws unless the action fits the task (whose it is, its state). */
function checkTask(deps: TaskServiceDeps, caller: Caller, action: Action) {
  const wrong = taskActionError(deps.store, action, caller);
  if (wrong) throw new TaskError(wrong, "bad_request");
}

/** The task, if `caller` created it or a task above it. */
export function readableTask(store: Store, caller: Caller, id: string): Task {
  const chain = store.tasks.chain(id);
  if (!chain[0] || !chain.some((t) => t.requestedBy === caller)) {
    throw new TaskError(`no task ${id} of yours`, "not_found");
  }
  return chain[0];
}

export type AgentEntry = {
  id: AgentId;
  name: string;
  description?: string;
  /** Whether the agent lists this caller (or `*`) in `accepts_tasks_from`. */
  acceptsTasks: boolean;
  /** Where a task works when it names no folder (ADR 0073). */
  workspace?: string;
  /** Folders a task may name, or lie inside. */
  workspaces?: string[];
  /** The team it belongs to and its role there (ADR 0096). */
  team?: TeamId;
  teamRole?: TeamRole;
};

/** Whether the agent lists `caller` (or `*`, or `external:*` for an outside one). */
function acceptsFrom(spec: AgentSpec, caller: Caller): boolean {
  return (spec.acceptsTasksFrom ?? []).some(
    (c) =>
      c === "*" ||
      c === caller ||
      (c === "external:*" && caller.startsWith("external:")),
  );
}

export function listAgents(
  deps: TaskServiceDeps,
  caller: Caller,
): AgentEntry[] {
  return loadSpecs(deps.agentsDir).map((s) => ({
    id: s.id,
    name: s.name,
    ...(s.description && { description: s.description }),
    ...(s.workspace && { workspace: s.workspace }),
    ...(s.workspaces && { workspaces: s.workspaces }),
    ...(s.team && { team: s.team, teamRole: s.teamRole }),
    acceptsTasks: acceptsFrom(s, caller),
  }));
}

export async function createTask(
  deps: TaskServiceDeps,
  caller: Caller,
  req: { agent: string; input: string; workspace?: string },
): Promise<Task> {
  if (!req.input.trim()) throw new TaskError("input is empty", "bad_request");
  // `team:<id>` becomes the team's lead before anything looks at the target (ADR 0096).
  const target = resolveTarget(deps.agentsDir, req.agent);
  if ("error" in target) throw new TaskError(target.error, "not_found");
  const { agent, team } = target;
  if (!agentExists(deps.agentsDir, agent)) {
    throw new TaskError(`unknown agent '${agent}'`, "not_found");
  }
  checkTask(deps, caller, { kind: "create_task", agent, input: req.input });
  const ws = withTaskWorkspace(deps.agentsDir, {
    kind: "create_task",
    agent,
    input: req.input,
    ...(req.workspace !== undefined && { workspace: req.workspace }),
  });
  if ("error" in ws) throw new TaskError(ws.error, "bad_request");
  const { action } = ws;
  const facts = taskFacts(deps.store, caller);
  await gated(deps, caller, action, facts, team);
  const id = newTaskId();
  const budgetUsd = newTaskBudget(siblingSpec(deps.agentsDir, agent), facts);
  apply(deps, [
    {
      op: "create",
      id,
      agent,
      input: req.input,
      requestedBy: caller,
      ...(budgetUsd !== undefined && { budgetUsd }),
      ...(action.workspace && { workspace: action.workspace }),
      ...(team && { team }),
    },
  ]);
  return deps.store.tasks.get(id) as Task;
}

export async function replyTask(
  deps: TaskServiceDeps,
  caller: Caller,
  taskId: string,
  message: string,
): Promise<Task> {
  const action: Action = { kind: "reply_task", taskId, message };
  checkTask(deps, caller, action);
  // Its own task or one below it; the gate decides on another's (ADR 0114).
  const relation = taskRelation(deps.store, taskId, caller) ?? "other";
  await gated(deps, caller, action, { relation });
  const via = replyVia(deps.store, taskId, caller);
  apply(deps, [
    { op: "reply", taskId, from: caller, message, ...(via && { via }) },
  ]);
  return deps.store.tasks.get(taskId) as Task;
}

export async function cancelTask(
  deps: TaskServiceDeps,
  caller: Caller,
  taskId: string,
): Promise<Task> {
  const action: Action = { kind: "cancel_task", taskId };
  checkTask(deps, caller, action);
  // Its own task or one below it; the gate decides on another's (ADR 0090).
  const relation = taskRelation(deps.store, taskId, caller) ?? "other";
  await gated(deps, caller, action, { relation });
  apply(deps, [{ op: "cancel", taskId, by: caller }]);
  return deps.store.tasks.get(taskId) as Task;
}

/** The caller's tasks and those below them, newest first (ADR 0090). */
export function listTasks(
  deps: TaskServiceDeps,
  caller: Caller,
  opts: { open?: boolean } = {},
) {
  return listTaskLines(deps.store, caller, opts);
}

/** The task with its last `recent` events. */
export function getTask(
  deps: TaskServiceDeps,
  caller: Caller,
  id: string,
  recent = 20,
): { task: Task; events: TaskEvent[] } {
  const task = readableTask(deps.store, caller, id);
  const last = deps.store.tasks.events(id, 0, 100_000).slice(-recent);
  return { task, events: last };
}

/**
 * Milestones after `afterSeq`, waiting up to `waitSeconds` for one. The cursor
 * moves past skipped events too, so they never come back.
 */
export async function watchTask(
  deps: TaskServiceDeps,
  caller: Caller,
  id: string,
  opts: { afterSeq?: number; waitSeconds?: number; signal?: AbortSignal } = {},
): Promise<{ events: TaskEvent[]; cursor: number; task: Task }> {
  readableTask(deps.store, caller, id);
  const deadline = Date.now() + clampWait(opts.waitSeconds, 20) * 1000;
  let cursor = opts.afterSeq ?? 0;
  for (;;) {
    const fresh = deps.store.tasks.events(id, cursor);
    const last = fresh.at(-1);
    if (last) cursor = last.seq;
    const events = fresh.filter((e) => MILESTONES.includes(e.type));
    const task = deps.store.tasks.get(id) as Task;
    if (events.length > 0 || isFinal(task.state) || Date.now() >= deadline) {
      return { events, cursor, task };
    }
    if (opts.signal?.aborted) return { events, cursor, task };
    await sleep(deps.pollMs ?? 250);
  }
}

/** Waits up to `waitSeconds` for the task to reach a final state; returns it either way. */
export async function waitForFinal(
  deps: TaskServiceDeps,
  caller: Caller,
  id: string,
  waitSeconds: number,
): Promise<Task> {
  const deadline = Date.now() + clampWait(waitSeconds, 0) * 1000;
  for (;;) {
    const task = readableTask(deps.store, caller, id);
    if (isFinal(task.state) || Date.now() >= deadline) return task;
    await sleep(deps.pollMs ?? 250);
  }
}
