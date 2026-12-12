// Feedback on a finished task's result (ADR 0126): one record per giver and
// task, updated when the giver sends it again, with what the feedback agent
// did about it. Deciding what to do is not done here (src/feedback/).
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import type { AgentId } from "../core/domain/types.ts";
import { now } from "./rows.ts";
import type { Caller } from "./tasks.ts";

export const RATINGS = ["good", "mixed", "bad"] as const;
export type Rating = (typeof RATINGS)[number];

/** Who judged: the person using the client, or the client's own model. */
export const SOURCES = ["user", "model"] as const;
export type FeedbackSource = (typeof SOURCES)[number];

/** Fixed labels, so feedback can be counted and grouped, not only read. */
export const CATEGORIES = [
  "wrong",
  "incomplete",
  "ignored-instructions",
  "off-scope",
  "quality",
  "too-slow",
  "too-costly",
  "unsafe",
  "great",
  "other",
] as const;
export type FeedbackCategory = (typeof CATEGORIES)[number];

/**
 * noted: stored, nothing to triage (a plain good rating); new: needs triage
 * but no triage task runs; triaging: the feedback agent works on it; the rest
 * are its outcomes.
 */
export const FEEDBACK_STATUSES = [
  "noted",
  "new",
  "triaging",
  "applied",
  "handed-off",
  "dismissed",
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** The outcomes `resolve` may set. */
export const RESOLUTIONS = ["applied", "handed-off", "dismissed"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** Something done about a feedback, kept as its provenance. */
export type FeedbackAction =
  | {
      kind: "memory";
      op: "remember" | "forget";
      agent: AgentId;
      scope: "role" | "project";
      topic: string;
      note: string;
      by: AgentId;
      at: string;
    }
  | { kind: "task"; taskId: string; agent: AgentId; by: AgentId; at: string };

export type Feedback = {
  /** `fb_` + 8 hex. */
  id: string;
  taskId: string;
  /** The agent whose result was rated. */
  agent: AgentId;
  givenBy: Caller;
  source: FeedbackSource;
  rating: Rating;
  categories: FeedbackCategory[];
  comment?: string;
  /** What the right result would have been. */
  expected?: string;
  status: FeedbackStatus;
  triageTaskId?: string;
  /** The feedback agent's summary of what it did and why. */
  resolution?: string;
  actions: FeedbackAction[];
  createdAt: string;
  updatedAt: string;
};

export type NewFeedback = {
  taskId: string;
  agent: AgentId;
  givenBy: Caller;
  source: FeedbackSource;
  rating: Rating;
  categories: FeedbackCategory[];
  comment?: string;
  expected?: string;
  status: FeedbackStatus;
};

export type FeedbackQuery = {
  givenBy?: Caller;
  agent?: AgentId;
  taskId?: string;
  status?: FeedbackStatus;
  limit?: number;
};

export interface FeedbackStore {
  get(id: string): Feedback | null;
  /** The giver's feedback on a task, if any. */
  of(taskId: string, givenBy: Caller): Feedback | null;
  /** Newest first. */
  list(q?: FeedbackQuery): Feedback[];
  /** The feedback whose triage task this is, if any. */
  byTriageTask(taskId: string): Feedback | null;
  /**
   * Stores new feedback, or replaces the giver's earlier feedback on the task:
   * the id stays, the outcome is cleared.
   */
  upsert(f: NewFeedback): Feedback;
  setTriage(
    id: string,
    triageTaskId: string | null,
    status: FeedbackStatus,
  ): Feedback;
  addAction(id: string, action: FeedbackAction): Feedback;
  resolve(id: string, status: Resolution, resolution: string): Feedback;
}

type FeedbackRow = {
  id: string;
  task_id: string;
  agent: string;
  given_by: string;
  source: FeedbackSource;
  rating: Rating;
  categories_json: string;
  comment: string | null;
  expected: string | null;
  status: FeedbackStatus;
  triage_task_id: string | null;
  resolution: string | null;
  actions_json: string;
  created_at: string;
  updated_at: string;
};

const toFeedback = (r: FeedbackRow): Feedback => ({
  id: r.id,
  taskId: r.task_id,
  agent: r.agent,
  givenBy: r.given_by as Caller,
  source: r.source,
  rating: r.rating,
  categories: JSON.parse(r.categories_json),
  ...(r.comment !== null && { comment: r.comment }),
  ...(r.expected !== null && { expected: r.expected }),
  status: r.status,
  ...(r.triage_task_id !== null && { triageTaskId: r.triage_task_id }),
  ...(r.resolution !== null && { resolution: r.resolution }),
  actions: JSON.parse(r.actions_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const newFeedbackId = () => `fb_${randomBytes(4).toString("hex")}`;

export class SqliteFeedback implements FeedbackStore {
  constructor(private readonly db: Database.Database) {}

  get(id: string): Feedback | null {
    const row = this.db
      .prepare("SELECT * FROM feedback WHERE id = ?")
      .get(id) as FeedbackRow | undefined;
    return row ? toFeedback(row) : null;
  }

  of(taskId: string, givenBy: Caller): Feedback | null {
    const row = this.db
      .prepare("SELECT * FROM feedback WHERE task_id = ? AND given_by = ?")
      .get(taskId, givenBy) as FeedbackRow | undefined;
    return row ? toFeedback(row) : null;
  }

  list(q: FeedbackQuery = {}): Feedback[] {
    const where: string[] = [];
    const args: unknown[] = [];
    for (const [column, value] of [
      ["given_by", q.givenBy],
      ["agent", q.agent],
      ["task_id", q.taskId],
      ["status", q.status],
    ] as const) {
      if (value === undefined) continue;
      where.push(`${column} = ?`);
      args.push(value);
    }
    const sql = `SELECT * FROM feedback${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
      ORDER BY updated_at DESC, rowid DESC LIMIT ?`;
    const rows = this.db
      .prepare(sql)
      .all(...args, q.limit ?? 100) as FeedbackRow[];
    return rows.map(toFeedback);
  }

  byTriageTask(taskId: string): Feedback | null {
    const row = this.db
      .prepare("SELECT * FROM feedback WHERE triage_task_id = ?")
      .get(taskId) as FeedbackRow | undefined;
    return row ? toFeedback(row) : null;
  }

  upsert(f: NewFeedback): Feedback {
    const at = now();
    const known = this.of(f.taskId, f.givenBy);
    const fields = [
      f.source,
      f.rating,
      JSON.stringify(f.categories),
      f.comment ?? null,
      f.expected ?? null,
      f.status,
    ];
    if (known) {
      this.db
        .prepare(
          `UPDATE feedback SET source = ?, rating = ?, categories_json = ?, comment = ?,
             expected = ?, status = ?, triage_task_id = NULL, resolution = NULL,
             updated_at = ? WHERE id = ?`,
        )
        .run(...fields, at, known.id);
      return this.get(known.id) as Feedback;
    }
    const id = newFeedbackId();
    this.db
      .prepare(
        `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
           comment, expected, status, actions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(id, f.taskId, f.agent, f.givenBy, ...fields, at, at);
    return this.get(id) as Feedback;
  }

  setTriage(
    id: string,
    triageTaskId: string | null,
    status: FeedbackStatus,
  ): Feedback {
    this.db
      .prepare(
        "UPDATE feedback SET triage_task_id = ?, status = ?, updated_at = ? WHERE id = ?",
      )
      .run(triageTaskId, status, now(), id);
    return this.must(id);
  }

  addAction(id: string, action: FeedbackAction): Feedback {
    const f = this.must(id);
    this.db
      .prepare(
        "UPDATE feedback SET actions_json = ?, updated_at = ? WHERE id = ?",
      )
      .run(JSON.stringify([...f.actions, action]), now(), id);
    return this.must(id);
  }

  resolve(id: string, status: Resolution, resolution: string): Feedback {
    this.db
      .prepare(
        "UPDATE feedback SET status = ?, resolution = ?, updated_at = ? WHERE id = ?",
      )
      .run(status, resolution, now(), id);
    return this.must(id);
  }

  private must(id: string): Feedback {
    const f = this.get(id);
    if (!f) throw new Error(`no feedback ${id}`);
    return f;
  }
}
