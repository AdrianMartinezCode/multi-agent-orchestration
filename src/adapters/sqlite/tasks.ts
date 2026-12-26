// Tasks with A2A states and their stored event log (ADR 0064).
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { canMove, FINAL_STATES, taskThread } from "../../core/domain/task.ts";
import type { AgentId } from "../../core/domain/types.ts";
import type {
  Caller,
  NewTask,
  Task,
  TaskEvent,
  TaskEventType,
  TaskState,
  TaskStore,
} from "../../ports/store/task.ts";
import { now } from "./rows.ts";

export const newTaskId = () => `t_${randomBytes(4).toString("hex")}`;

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

/** Guards against a corrupt parent loop when walking the chain. */
const MAX_CHAIN = 64;

export class SqliteTasks implements TaskStore {
  constructor(private readonly db: Database.Database) {}

  create(t: NewTask): Task {
    const id = t.id ?? newTaskId();
    const at = now();
    return this.db
      .transaction(() => {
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
      })
      .immediate();
  }

  get(id: string): Task | null {
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as
      | TaskRow
      | undefined;
    return row ? toTask(row) : null;
  }

  list(
    opts: {
      limit?: number;
      requestedBy?: Caller;
      allUnfinished?: boolean;
    } = {},
  ): Task[] {
    const by = opts.requestedBy === undefined ? [] : [opts.requestedBy];
    const mine = by.length > 0 ? "requested_by = ?" : "1";
    const newest = "ORDER BY created_at DESC, rowid DESC";
    const limit = opts.limit ?? 100;
    const final = FINAL_STATES.map(() => "?").join(", ");
    const rows = (
      opts.allUnfinished
        ? this.db
            .prepare(
              `SELECT * FROM tasks WHERE ${mine} AND (state NOT IN (${final})
                 OR rowid IN (SELECT rowid FROM tasks
                   WHERE ${mine} AND state IN (${final}) ${newest} LIMIT ?))
               ${newest}`,
            )
            .all(...by, ...FINAL_STATES, ...by, ...FINAL_STATES, limit)
        : this.db
            .prepare(`SELECT * FROM tasks WHERE ${mine} ${newest} LIMIT ?`)
            .all(...by, limit)
    ) as TaskRow[];
    return rows.map(toTask);
  }

  setState(
    id: string,
    state: TaskState,
    opts: { result?: string; error?: string; question?: string } = {},
  ): Task {
    return this.db
      .transaction(() => {
        const task = this.get(id);
        if (!task) throw new Error(`no task ${id}`);
        if (!canMove(task.state, state)) {
          throw new Error(
            `task ${id} is ${task.state}, cannot become ${state}`,
          );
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
      })
      .immediate();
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
    return this.db
      .transaction(() => {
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
      })
      .immediate();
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
