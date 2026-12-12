// Tasks with A2A states and their stored event log (ADR 0064).
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import type { AgentId, TeamId } from "../core/domain/types.ts";
import { now } from "./rows.ts";

export const TASK_STATES = [
  "submitted",
  "working",
  "input-required",
  "completed",
  "failed",
  "canceled",
] as const;

export type TaskState = (typeof TASK_STATES)[number];

/** States a task never leaves. */
export const FINAL_STATES: readonly TaskState[] = [
  "completed",
  "failed",
  "canceled",
];

const MOVES: Record<TaskState, readonly TaskState[]> = {
  submitted: ["working", "failed", "canceled"],
  working: ["input-required", "completed", "failed", "canceled"],
  "input-required": ["working", "failed", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
};

export const canMove = (from: TaskState, to: TaskState): boolean =>
  MOVES[from].includes(to);

export const isFinal = (state: TaskState): boolean =>
  FINAL_STATES.includes(state);

/** Who asked: an agent, the human, or an outside session `external:<name>`. */
export type Caller = AgentId | "human" | `external:${string}`;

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

export const newTaskId = () => `t_${randomBytes(4).toString("hex")}`;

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
  | "feedback.resolved";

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
  list(opts?: { limit?: number; requestedBy?: Caller }): Task[];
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

type TaskRow = {
  id: string;
  agent: string;
  requested_by: string;
  parent_task_id: string | null;
  thread: string;
  reply_thread: string | null;
  cause: string | null;
  input: string;
  state: TaskState;
  result: string | null;
  error: string | null;
  budget_usd: number | null;
  workspace: string | null;
  team: string | null;
  cost_usd: number;
  created_at: string;
  updated_at: string;
};

type EventRow = {
  task_id: string;
  seq: number;
  type: TaskEventType;
  data_json: string;
  created_at: string;
};

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  agent: r.agent,
  requestedBy: r.requested_by as Caller,
  ...(r.parent_task_id !== null && { parentTaskId: r.parent_task_id }),
  thread: r.thread,
  ...(r.reply_thread !== null && { replyThread: r.reply_thread }),
  ...(r.cause !== null && { cause: r.cause }),
  input: r.input,
  state: r.state,
  ...(r.result !== null && { result: r.result }),
  ...(r.error !== null && { error: r.error }),
  ...(r.budget_usd !== null && { budgetUsd: r.budget_usd }),
  ...(r.workspace !== null && { workspace: r.workspace }),
  ...(r.team !== null && { team: r.team }),
  costUsd: r.cost_usd,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toEvent = (r: EventRow): TaskEvent => ({
  taskId: r.task_id,
  seq: r.seq,
  type: r.type,
  data: JSON.parse(r.data_json),
  at: r.created_at,
});

const THREAD_PREFIX = "task:";

/** The thread a task's messages run in. */
export const taskThread = (id: string) => `${THREAD_PREFIX}${id}`;

/** The task a thread belongs to, or null for any other thread. */
export const taskIdOf = (thread: string): string | null =>
  thread.startsWith(THREAD_PREFIX) ? thread.slice(THREAD_PREFIX.length) : null;

/** Guards against a corrupt parent loop when walking the chain. */
const MAX_CHAIN = 64;

export class SqliteTasks implements TaskStore {
  constructor(private readonly db: Database.Database) {}

  create(t: NewTask): Task {
    const id = t.id ?? newTaskId();
    const at = now();
    return this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, reply_thread,
                              cause, input, state, budget_usd, workspace, team, cost_usd,
                              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          id,
          t.agent,
          t.requestedBy,
          t.parentTaskId ?? null,
          taskThread(id),
          t.replyThread ?? null,
          t.cause ?? null,
          t.input,
          t.budgetUsd ?? null,
          t.workspace ?? null,
          t.team ?? null,
          at,
          at,
        );
      this.append(id, "task.state", { state: "submitted" });
      return this.get(id) as Task;
    })();
  }

  get(id: string): Task | null {
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as
      | TaskRow
      | undefined;
    return row ? toTask(row) : null;
  }

  list(opts: { limit?: number; requestedBy?: Caller } = {}): Task[] {
    const limit = opts.limit ?? 100;
    const rows = (
      opts.requestedBy === undefined
        ? this.db
            .prepare(
              "SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT ?",
            )
            .all(limit)
        : this.db
            .prepare(
              `SELECT * FROM tasks WHERE requested_by = ?
               ORDER BY created_at DESC, rowid DESC LIMIT ?`,
            )
            .all(opts.requestedBy, limit)
    ) as TaskRow[];
    return rows.map(toTask);
  }

  setState(
    id: string,
    state: TaskState,
    opts: { result?: string; error?: string; question?: string } = {},
  ): Task {
    return this.db.transaction(() => {
      const task = this.get(id);
      if (!task) throw new Error(`no task ${id}`);
      if (!canMove(task.state, state)) {
        throw new Error(`task ${id} is ${task.state}, cannot become ${state}`);
      }
      this.db
        .prepare(
          `UPDATE tasks SET state = ?, result = coalesce(?, result),
                            error = coalesce(?, error), updated_at = ?
           WHERE id = ?`,
        )
        .run(state, opts.result ?? null, opts.error ?? null, now(), id);
      this.append(id, "task.state", {
        state,
        from: task.state,
        ...(opts.result !== undefined && { result: opts.result }),
        ...(opts.error !== undefined && { error: opts.error }),
        ...(opts.question !== undefined && { question: opts.question }),
      });
      return this.get(id) as Task;
    })();
  }

  addCost(id: string, usd: number): void {
    this.db
      .prepare(
        "UPDATE tasks SET cost_usd = cost_usd + ?, updated_at = ? WHERE id = ?",
      )
      .run(usd, now(), id);
  }

  append(
    taskId: string,
    type: TaskEventType,
    data: Record<string, unknown> = {},
  ): TaskEvent {
    return this.db.transaction(() => {
      const { next } = this.db
        .prepare(
          "SELECT coalesce(max(seq), 0) + 1 AS next FROM task_events WHERE task_id = ?",
        )
        .get(taskId) as { next: number };
      const at = now();
      this.db
        .prepare(
          `INSERT INTO task_events (task_id, seq, type, data_json, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(taskId, next, type, JSON.stringify(data), at);
      return { taskId, seq: next, type, data, at };
    })();
  }

  events(taskId: string, afterSeq = 0, limit = 200): TaskEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM task_events WHERE task_id = ? AND seq > ?
         ORDER BY seq LIMIT ?`,
      )
      .all(taskId, afterSeq, limit) as EventRow[];
    return rows.map(toEvent);
  }

  eventsOfType(taskId: string, type: TaskEventType): TaskEvent[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM task_events WHERE task_id = ? AND type = ? ORDER BY seq",
      )
      .all(taskId, type) as EventRow[];
    return rows.map(toEvent);
  }

  openCount(requestedBy: Caller): number {
    return this.countWhere("requested_by = ?", requestedBy, FINAL_STATES, true);
  }

  runningCount(agent: AgentId): number {
    return this.countWhere(
      "agent = ?",
      agent,
      ["working", "input-required"],
      false,
    );
  }

  chain(id: string): Task[] {
    const out: Task[] = [];
    let next: string | undefined = id;
    while (next !== undefined && out.length < MAX_CHAIN) {
      const task = this.get(next);
      if (!task) break;
      out.push(task);
      next = task.parentTaskId;
    }
    return out;
  }

  children(id: string): Task[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at, rowid",
        )
        .all(id) as TaskRow[]
    ).map(toTask);
  }

  workflowTasks(): Task[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM tasks WHERE substr(input, 1, 10) = 'Workflow: '
           ORDER BY created_at DESC, rowid DESC`,
        )
        .all() as TaskRow[]
    ).map(toTask);
  }

  eventsSince(cursor: number, limit = 200): (TaskEvent & { cursor: number })[] {
    const rows = this.db
      .prepare(
        "SELECT rowid AS cursor, * FROM task_events WHERE rowid > ? ORDER BY rowid LIMIT ?",
      )
      .all(cursor, limit) as (EventRow & { cursor: number })[];
    return rows.map((r) => ({ ...toEvent(r), cursor: r.cursor }));
  }

  latestCursor(): number {
    return (
      this.db
        .prepare("SELECT coalesce(max(rowid), 0) AS n FROM task_events")
        .get() as { n: number }
    ).n;
  }

  private countWhere(
    where: string,
    value: string,
    states: readonly TaskState[],
    exclude: boolean,
  ): number {
    const marks = states.map(() => "?").join(", ");
    const row = this.db
      .prepare(
        `SELECT count(*) AS n FROM tasks
         WHERE ${where} AND state ${exclude ? "NOT IN" : "IN"} (${marks})`,
      )
      .get(value, ...states) as { n: number };
    return row.n;
  }
}
