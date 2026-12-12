import type Database from "better-sqlite3";
import type { LogRow } from "../../../ports/store/store.ts";
import {
  type AuditRow,
  type MessageRow,
  type TurnRow,
  toAuditEntry,
  toStored,
  toTurn,
} from "../rows.ts";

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
    .prepare(
      `SELECT * FROM (
         SELECT 'message' AS src, 0 AS ord, seq, created_at, id AS key FROM messages
         WHERE @thread IS NULL OR thread = @thread
         UNION ALL
         SELECT 'audit', 1, a.seq, a.created_at, CAST(a.seq AS TEXT) FROM audit a
         LEFT JOIN messages m ON m.id = a.message_id
         WHERE @thread IS NULL OR m.thread = @thread
         UNION ALL
         SELECT 'turn', 2, 0, t.created_at, t.message_id FROM turns t
         JOIN messages m ON m.id = t.message_id
         WHERE @thread IS NULL OR m.thread = @thread
       )
       ORDER BY created_at DESC, ord DESC, seq DESC
       LIMIT @limit`,
    )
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
