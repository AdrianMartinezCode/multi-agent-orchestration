// Feedback on a finished task's result (ADR 0126): one record per giver and
// task, updated when the giver sends it again, with what the feedback agent
// did about it. Deciding what to do is not done here (src/feedback/).
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { now } from "../../../adapters/sqlite/rows.ts";
import type { Caller } from "../../../ports/store/task.ts";
import {
  DEFAULT_REACTION_SETTINGS,
  parseReactionSettings,
} from "../domain/values.ts";
import type {
  Feedback,
  FeedbackAction,
  FeedbackQuery,
  FeedbackSource,
  FeedbackStatus,
  FeedbackStore,
  NewFeedback,
  Rating,
  ReactionReads,
  ReactionSettings,
  ReactionSettingsStore,
  ReadResult,
  Resolution,
} from "../ports/store.ts";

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
  quote: string | null;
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
  ...(r.quote !== null && { quote: r.quote }),
  status: r.status,
  ...(r.triage_task_id !== null && { triageTaskId: r.triage_task_id }),
  ...(r.resolution !== null && { resolution: r.resolution }),
  actions: JSON.parse(r.actions_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const newFeedbackId = () => `fb_${randomBytes(4).toString("hex")}`;

const SETTINGS_KEY = "feedback.reactions";

/** The reactions setting in the `settings` table (ADR 0172), as the gate's trace setting is. */
export class SqliteReactionSettings implements ReactionSettingsStore {
  constructor(private readonly db: Database.Database) {}

  get(): ReactionSettings {
    try {
      const row = this.db
        .prepare("SELECT value_json FROM settings WHERE key = ?")
        .get(SETTINGS_KEY) as { value_json: string } | undefined;
      return row
        ? parseReactionSettings(JSON.parse(row.value_json))
        : DEFAULT_REACTION_SETTINGS;
    } catch (err) {
      // A bad value must not turn reading on: fall back to the default (off).
      process.stderr.write(
        `feedback: reaction_error: settings: ${String(err)}\n`,
      );
      return DEFAULT_REACTION_SETTINGS;
    }
  }

  put(settings: ReactionSettings): void {
    const valid = parseReactionSettings(settings);
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run(SETTINGS_KEY, JSON.stringify(valid), now());
  }
}

/** The `reaction_reads` table (ADR 0172). */
export class SqliteReactionReads implements ReactionReads {
  constructor(private readonly db: Database.Database) {}

  claim(
    key: string,
    session: string,
    taskId: string | null,
    at: string = now(),
  ): boolean {
    const r = this.db
      .prepare(
        `INSERT OR IGNORE INTO reaction_reads (key, session, task_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(key, session, taskId, at);
    return r.changes === 1;
  }

  finish(key: string, result: ReadResult): void {
    this.db
      .prepare(
        `UPDATE reaction_reads SET task_id = COALESCE(?, task_id), rating = ?,
           cost_usd = ?, outcome = ? WHERE key = ?`,
      )
      .run(
        result.taskId ?? null,
        result.rating,
        result.costUsd,
        result.outcome,
        key,
      );
  }

  callsToday(dayUtc: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM reaction_reads
         WHERE substr(created_at, 1, 10) = ? AND (outcome IS NULL OR outcome <> 'no_candidate')`,
      )
      .get(dayUtc) as { n: number };
    return row.n;
  }
}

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
      f.quote ?? null,
      f.status,
    ];
    if (known) {
      this.db
        .prepare(
          `UPDATE feedback SET source = ?, rating = ?, categories_json = ?, comment = ?,
             expected = ?, quote = ?, status = ?, triage_task_id = NULL, resolution = NULL,
             updated_at = ? WHERE id = ?`,
        )
        .run(...fields, at, known.id);
      return this.get(known.id) as Feedback;
    }
    const id = newFeedbackId();
    this.db
      .prepare(
        `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
           comment, expected, quote, status, actions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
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
