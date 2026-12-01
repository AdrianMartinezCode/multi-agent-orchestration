import type Database from "better-sqlite3";

/** Committed turns whose trigger message is in `thread` (ADR 0035). */
export function threadTurns(db: Database.Database, thread: string): number {
  const row = db
    .prepare(
      `SELECT count(*) AS n FROM turns t
       JOIN messages m ON m.id = t.message_id
       WHERE m.thread = ?`,
    )
    .get(thread) as { n: number };
  return row.n;
}
