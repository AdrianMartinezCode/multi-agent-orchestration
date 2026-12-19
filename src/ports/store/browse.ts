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
  | "feedback"
  | "eval_runs"
  | "eval_results"
  | "eval_labels"
  | "eval_findings"
  | "eval_proposals";

export type TablePage = {
  table: DbTable;
  /** Newest first; each row has `_rowid`. */
  rows: Record<string, unknown>[];
  /** Pass as `before` for the next, older page; null at the end. */
  next: number | null;
};

export interface DbBrowser {
  /** Row counts of the tables the database tab may read (ADR 0046). */
  tableCounts(): { name: DbTable; rows: number }[];
  /** One page of an allow-listed table, newest first (ADR 0046). */
  readTable(
    table: DbTable,
    opts: { before: number | null; limit: number },
  ): TablePage;
}
