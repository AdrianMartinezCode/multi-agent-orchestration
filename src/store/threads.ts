import type Database from "better-sqlite3";

/** True when the thread holds a message from an outside source (ADR 0039). */
export function threadTainted(db: Database.Database, thread: string): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM messages WHERE thread = ? AND from_agent LIKE 'source:%' LIMIT 1",
      )
      .get(thread) !== undefined
  );
}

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
