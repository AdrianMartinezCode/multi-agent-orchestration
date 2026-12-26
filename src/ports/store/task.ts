// Tasks with A2A states and their stored event log (ADR 0064).
import type { TaskState } from "../../core/domain/task.ts";
import type { AgentId, TeamId } from "../../core/domain/types.ts";

export type { TaskState };

import type { Caller } from "../../core/domain/caller.ts";

export type { Caller };

export type Task = {
  /** `t_` + 8 hex. */
  id: string;
  /** The agent that does the work. */
  agent: AgentId;
  requestedBy: Caller;
  /** The task whose run created this one. */
  parentTaskId?: string;
  /** `task:<id>`: the thread the task's messages run in. */
  thread: string;
  /** The caller's thread, where an agent caller hears back (ADR 0065). */
  replyThread?: string;
  /** The message whose turn created the task. */
  cause?: string;
  input: string;
  state: TaskState;
  result?: string;
  error?: string;
  budgetUsd?: number;
  /** The repo the task's agent works in, when the caller named one (ADR 0073). */
  workspace?: string;
  /** The `team:<id>` it was addressed to; `agent` is that team's lead (ADR 0096). */
  team?: TeamId;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
  /**
   * Set only when the page's routes serialize the task: the workflow named by
   * an input starting `Workflow: <name>`, and its current step (ADR 0115).
   * Never stored.
   */
  workflow?: string;
  step?: string;
};

export type NewTask = Pick<Task, "agent" | "requestedBy" | "input"> &
  Partial<
    Pick<
      Task,
      | "id"
      | "parentTaskId"
      | "replyThread"
      | "cause"
      | "budgetUsd"
      | "workspace"
      | "team"
    >
  >;

export type TaskEventType =
  | "task.state"
  | "run.started"
  | "tool.called"
  | "subagent.started"
  | "subagent.done"
  | "run.done"
  | "run.timeout"
  | "run.stalled"
  | "message"
  /** A run's plan was set, revised, approved or a step marked (ADR 0120). */
  | "plan.updated"
  /** Someone rated the task's result, or its feedback was resolved (ADR 0126). */
  | "feedback.given"
  | "feedback.resolved"
  /** An approved `land_plugin` landed this checkout; `register_plugin` may follow without an ask (ADR 0161). */
  | "plugin.landed"
  /** `register_plugin` added this task's workspace as a plugin (ADR 0161). */
  | "plugin.registered";

export type TaskEvent = {
  taskId: string;
  /** From 1, per task. */
  seq: number;
  type: TaskEventType;
  data: Record<string, unknown>;
  at: string;
};

export interface TaskStore {
  /** A new `submitted` task; its `task.state` event is `seq` 1. */
  create(t: NewTask): Task;
  get(id: string): Task | null;
  /** Newest first. */
  /**
   * Newest first. `allUnfinished` returns every task not in a final state,
   * however old, and `limit` then counts only the finished ones.
   */
  list(opts?: {
    limit?: number;
    requestedBy?: Caller;
    allUnfinished?: boolean;
  }): Task[];
  /**
   * Moves the task and appends its `task.state` event, in one transaction.
   * Throws on an unknown task or a move the state machine refuses.
   */
  setState(
    id: string,
    state: TaskState,
    opts?: { result?: string; error?: string; question?: string },
  ): Task;
  addCost(id: string, usd: number): void;
  /** Appends one event with the task's next `seq`. */
  append(
    taskId: string,
    type: TaskEventType,
    data?: Record<string, unknown>,
  ): TaskEvent;
  /** Events with `seq > afterSeq`, oldest first. */
  events(taskId: string, afterSeq?: number, limit?: number): TaskEvent[];
  /** Every event of one type, oldest first (`events` stops at 200 rows). */
  eventsOfType(taskId: string, type: TaskEventType): TaskEvent[];
  /** Tasks the caller asked for that are not final. */
  openCount(requestedBy: Caller): number;
  /** The agent's tasks that are `working` or `input-required`. */
  runningCount(agent: AgentId): number;
  /** The task, then its parent, up to the root. Empty for an unknown id. */
  chain(id: string): Task[];
  /** Tasks whose parent is `id`, oldest first. */
  children(id: string): Task[];
  /** Tasks whose input starts `Workflow: `, newest first (ADR 0115). */
  workflowTasks(): Task[];
  /**
   * Events of every task after a store-wide cursor, oldest first, with the
   * cursor of each (ADR 0070). `latestCursor()` starts a feed at "now".
   */
  eventsSince(
    cursor: number,
    limit?: number,
  ): (TaskEvent & { cursor: number })[];
  latestCursor(): number;
}
