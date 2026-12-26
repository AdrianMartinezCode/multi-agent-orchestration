import type Database from "better-sqlite3";
import type { LogRow } from "../../../ports/store/log.ts";
import {
  type AuditRow,
  type MessageRow,
  type TurnRow,
  toAuditEntry,
  toStored,
  toTurn,
} from "../rows.ts";

// The newest rows of each table, then the newest of those. Each part is cut
// before the merge, so the whole history is never sorted: without a thread every
// part walks its created_at index, with one it reads only that thread's rows.
// CROSS JOIN fixes the join order. A turn has no seq; its negated rowid keeps
// turns of the same time in the order they always had.
const newest = (messages: string, audit: string, turns: string) => `
  SELECT * FROM (
    SELECT * FROM (
      SELECT 'message' AS src, 0 AS ord, m.seq, m.created_at, m.id AS key
      FROM ${messages} ORDER BY m.created_at DESC, m.seq DESC LIMIT @limit)
    UNION ALL
    SELECT * FROM (
      SELECT 'audit', 1, a.seq, a.created_at, CAST(a.seq AS TEXT)
      FROM ${audit} ORDER BY a.created_at DESC, a.seq DESC LIMIT @limit)
    UNION ALL
    SELECT * FROM (
      SELECT 'turn', 2, -t.rowid, t.created_at, t.message_id
      FROM ${turns} ORDER BY t.created_at DESC, t.rowid LIMIT @limit)
  )
  ORDER BY created_at DESC, ord DESC, seq DESC
  LIMIT @limit`;

const NEWEST = newest(
  "messages m",
  "audit a",
  "turns t CROSS JOIN messages m ON m.id = t.message_id",
);

const NEWEST_IN_THREAD = newest(
  "messages m WHERE m.thread = @thread",
  "messages m CROSS JOIN audit a ON a.message_id = m.id WHERE m.thread = @thread",
  "messages m CROSS JOIN turns t ON t.message_id = m.id WHERE m.thread = @thread",
);

/** Messages, gate decisions and turns, oldest first (the last `limit` rows). */
export function readLog(
  db: Database.Database,
  opts: { thread?: string; limit?: number } = {},
): LogRow[] {
  const thread = opts.thread ?? null;
  const limit = opts.limit ?? 100;
  // Audit rows and turns belong to a thread through the message whose turn produced them.
  // Ties on created_at keep insertion order within a source; across sources a turn's
  // effects (messages, audit, turn) are written in that order by the loop.
  const rows = db
    .prepare(thread === null ? NEWEST : NEWEST_IN_THREAD)
    .all({ thread, limit }) as {
    src: LogRow["type"];
    created_at: string;
    key: string;
  }[];

  const getMessage = db.prepare("SELECT * FROM messages WHERE id = ?");
  const getAudit = db.prepare("SELECT * FROM audit WHERE seq = ?");
  const getTurn = db.prepare("SELECT * FROM turns WHERE message_id = ?");
  return rows.reverse().map((r): LogRow => {
    switch (r.src) {
      case "message":
        return {
          type: "message",
          at: r.created_at,
          message: toStored(getMessage.get(r.key) as MessageRow),
        };
      case "audit":
        return {
          type: "audit",
          at: r.created_at,
          entry: toAuditEntry(getAudit.get(Number(r.key)) as AuditRow),
        };
      default:
        return {
          type: "turn",
          at: r.created_at,
          turn: toTurn(getTurn.get(r.key) as TurnRow),
        };
    }
  });
}
