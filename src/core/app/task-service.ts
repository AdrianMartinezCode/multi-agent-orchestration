// Task actions for callers outside a turn: outside Claude sessions through
// `/mcp/external` (ADR 0066), and later the page. Agents use the same ops
// through their tools (src/act.ts); both end in `applyTaskOps`.

import { registry } from "../../features/registry.ts";
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate, TaskFacts } from "../../ports/gate.ts";
import type { Ids } from "../../ports/ids.ts";
import type { AuditLog } from "../../ports/store/audit.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type {
  FeatureRepositories,
  Repositories,
  Transactional,
} from "../../ports/store/store.ts";
import type {
  Caller,
  Task,
  TaskEvent,
  TaskEventType,
} from "../../ports/store/task.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import type { Workspace } from "../../ports/workspace.ts";
import { resolveTarget } from "../domain/address.ts";
import { describeDecision } from "../domain/gate.ts";
import { isFinal } from "../domain/task.ts";
import { MAX_WAIT_SECONDS } from "../domain/task-limits.ts";
import type {
  Action,
  AgentId,
  AgentSpec,
  TeamId,
  TeamRole,
} from "../domain/types.ts";
import type { CancelRegistry } from "./cancel.ts";
import { newEffectSink, runChain } from "./chain/run.ts";
import { type TaskContext, taskSteps } from "./chain/task-steps.ts";
import type { ChainState, EffectSink } from "./chain/types.ts";
import { emitCancelled } from "./dismiss.ts";
import { listTasks as listTaskLines } from "./queries/task-views.ts";
import {
  newTaskBudget,
  siblingSpec,
  taskFacts,
  withTaskWorkspace,
} from "./task-guards.ts";
import {
  applyTaskOps,
  replyVia,
  type TaskOp,
  taskActionError,
  taskRelation,
} from "./tasks.ts";

/**
 * What task actions, and the feature routes and tools built on them, use: the
 * queue, the audit log, transactions, the entity repositories they read and
 * the repositories features own (`FeatureRepositories`).
 */
export type ServiceStore = Pick<
  MessageQueue,
  "maxAttempts" | "enqueue" | "get" | "fail" | "cancelThread"
> &
  Transactional &
  AuditLog &
  Pick<ThreadQueries, "threadMessages"> &
  Pick<
    Repositories,
    "tasks" | "approvals" | "questions" | "subscriptions" | "externals"
  > &
  FeatureRepositories;

export type TaskServiceDeps = {
  store: ServiceStore;
  gate: Gate;
  definitions: Definitions;
  /** Normalises the folder a new task names (ADR 0073). */
  workspace: Workspace;
  /** Times the waits in `watchTask` and `waitForFinal`. */
  clock: Clock;
  /** Makes the id of a task created here. */
  ids: Ids;
  events?: EventPublisher;
  /** Running turns, so a cancel stops them (ADR 0058). */
  cancels?: CancelRegistry;
  /** How often a wait looks at the store; 250 ms by default. */
  pollMs?: number;
  /** Where the calls come in: the external MCP API (default) or the HTTP API (ADR 0128). */
  path?: "external" | "http";
  /** Records the effects the chain applied; tests pass one. */
  effects?: EffectSink;
  /** The plugin registry file the plugin tools read and write (ADR 0154); none means this server has no registry. */
  pluginsFile?: string;
  /** Where agents' notes live, for the memory tools of outside sessions (ADR 0169); the default `data/memory` when unset. */
  memoryRoot?: string;
  /** The folder of the agents' instance worktrees when it is not the default, so an eval run finds a trial's folder (ADR 0162). */
  worktreesDir?: string;
  /** Turns the server runs at once, when this process is the server; a feature may keep its own parallel work within it (ADR 0168). */
  parallel?: number;
};

export class TaskError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "denied" | "bad_request" | "conflict",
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
  "run.stalled",
];

export { MAX_WAIT_SECONDS };

const clampWait = (s: number | undefined, fallback: number) =>
  Math.max(0, Math.min(MAX_WAIT_SECONDS, s ?? fallback));

/**
 * Checks the action with the gate as `caller` and audits it on the tool-call
 * chain (ADR 0128), runs `effect` only when allowed, and throws unless allowed.
 */
async function gated(
  deps: TaskServiceDeps,
  caller: Caller,
  action: Action,
  task: TaskFacts | undefined,
  team: TeamId | undefined,
  effect: () => void,
): Promise<void> {
  const { kind, ...args } = action;
  const state: ChainState<TaskContext> = {
    call: { id: "", name: kind, args },
    ctx: {
      path: deps.path ?? "external",
      effects: deps.effects ?? newEffectSink(),
      gate: deps.gate,
      audit: (entry) => deps.store.audit(entry),
      agentId: caller,
      action,
      ...(task && { facts: task }),
      ...(team && { team }),
      effect,
    },
  };
  await runChain<TaskContext>(
    [...taskSteps(), ...registry.interceptors],
    state,
  );
  throwOnDeny(state);
}

/** The service's way to say no: a denied action throws, as before the chain. */
function throwOnDeny(state: ChainState<TaskContext>): void {
  const result = state.result as NonNullable<ChainState["result"]>;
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
export function readableTask(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  id: string,
): Task {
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
  /** Leaves out plugin agents whose repo does not hold this folder (ADR 0164). */
  opts: { workspace?: string } = {},
): AgentEntry[] {
  return deps.definitions.specs(opts.workspace).map((s) => ({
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
  req: {
    agent: string;
    input: string;
    workspace?: string;
    /** A cap below the agent's own, for an eval trial (ADR 0162). */
    budgetUsd?: number;
  },
): Promise<Task> {
  if (!req.input.trim()) throw new TaskError("input is empty", "bad_request");
  // `team:<id>` becomes the team's lead before anything looks at the target (ADR 0096).
  const target = resolveTarget(deps.definitions, req.agent);
  if ("error" in target) throw new TaskError(target.error, "not_found");
  const { agent, team } = target;
  if (!deps.definitions.hasAgent(agent)) {
    throw new TaskError(`unknown agent '${agent}'`, "not_found");
  }
  checkTask(deps, caller, { kind: "create_task", agent, input: req.input });
  const ws = withTaskWorkspace(deps.workspace, deps.definitions, {
    kind: "create_task",
    agent,
    input: req.input,
    ...(req.workspace !== undefined && { workspace: req.workspace }),
  });
  if ("error" in ws) throw new TaskError(ws.error, "bad_request");
  const { action } = ws;
  const facts = taskFacts(deps.store, caller);
  let id = "";
  await gated(deps, caller, action, facts, team, () => {
    id = deps.ids.taskId();
    const capped = newTaskBudget(siblingSpec(deps.definitions, agent), facts);
    const budgetUsd =
      req.budgetUsd === undefined
        ? capped
        : Math.min(capped ?? req.budgetUsd, req.budgetUsd);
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
  });
  return deps.store.tasks.get(id) as Task;
}

/** Refuses an answer to a question the task no longer asks. */
function checkAsked(deps: TaskServiceDeps, taskId: string, asked?: number) {
  if (asked === undefined || !deps.store.tasks.get(taskId)) return;
  const last = deps.store.tasks
    .events(taskId, 0, 100_000)
    .findLast((e) => e.type === "task.state");
  if (last?.seq !== asked || last.data.state !== "input-required") {
    throw new TaskError(
      `task ${taskId} no longer asks the question you answered`,
      "conflict",
    );
  }
}

/** `asked` is the seq of the `task.state` event that put the question answered. */
export async function replyTask(
  deps: TaskServiceDeps,
  caller: Caller,
  taskId: string,
  message: string,
  asked?: number,
): Promise<Task> {
  const action: Action = { kind: "reply_task", taskId, message };
  checkAsked(deps, taskId, asked);
  checkTask(deps, caller, action);
  // Its own task or one below it; the gate decides on another's (ADR 0114).
  const relation = taskRelation(deps.store, taskId, caller) ?? "other";
  await gated(deps, caller, action, { relation }, undefined, () => {
    checkAsked(deps, taskId, asked);
    const via = replyVia(deps.store, taskId, caller);
    apply(deps, [
      { op: "reply", taskId, from: caller, message, ...(via && { via }) },
    ]);
  });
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
  await gated(deps, caller, action, { relation }, undefined, () => {
    apply(deps, [{ op: "cancel", taskId, by: caller }]);
  });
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
  const deadline = deps.clock.now() + clampWait(opts.waitSeconds, 20) * 1000;
  let cursor = opts.afterSeq ?? 0;
  for (;;) {
    const fresh = deps.store.tasks.events(id, cursor);
    const last = fresh.at(-1);
    if (last) cursor = last.seq;
    const events = fresh.filter((e) => MILESTONES.includes(e.type));
    const task = deps.store.tasks.get(id) as Task;
    if (
      events.length > 0 ||
      isFinal(task.state) ||
      deps.clock.now() >= deadline
    ) {
      return { events, cursor, task };
    }
    if (opts.signal?.aborted) return { events, cursor, task };
    await deps.clock.sleep(deps.pollMs ?? 250);
  }
}

/** Waits up to `waitSeconds` for the task to reach a final state; returns it either way. */
export async function waitForFinal(
  deps: TaskServiceDeps,
  caller: Caller,
  id: string,
  waitSeconds: number,
): Promise<Task> {
  const deadline = deps.clock.now() + clampWait(waitSeconds, 0) * 1000;
  for (;;) {
    const task = readableTask(deps.store, caller, id);
    if (isFinal(task.state) || deps.clock.now() >= deadline) return task;
    await deps.clock.sleep(deps.pollMs ?? 250);
  }
}
