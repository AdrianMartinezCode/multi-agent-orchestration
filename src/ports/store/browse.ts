/** Tables the database tab may read (ADR 0046). Nothing else, and no writes. */
export type DbTable =
  | "messages"
  | "turns"
  | "turn_steps"
  | "audit"
  | "sessions"
  | "approvals"
  | "schedules"
  | "tasks"
  | "task_events"
  | "plans"
  | "plan_revisions"
  | "plan_steps"
  | "feedback";

export type TablePage = {
  table: DbTable;
  /** Newest first; each row has `_rowid`. */
  rows: Record<string, unknown>[];
  /** Pass as `before` for the next, older page; null at the end. */
  next: number | null;
};
