// The log reads the newest rows of each table by index and merges them. It must
// return what sorting the whole history returned, in the same order.
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readLog } from "../src/adapters/sqlite/queries/log.ts";
import {
  type AuditRow,
  type MessageRow,
  type TurnRow,
  toAuditEntry,
  toStored,
  toTurn,
} from "../src/adapters/sqlite/rows.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";
import { plansOf, seedHistory, THREADS } from "./history-db.ts";

/** The log as it was read before: every row joined and sorted, then cut. */
function sortedLog(
  db: Database.Database,
  thread: string | null,
  limit: number,
) {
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
         SELECT 'turn', 2, 0, t.created_at, t.message_id FROM turns t NOT INDEXED
         CROSS JOIN messages m ON m.id = t.message_id
         WHERE @thread IS NULL OR m.thread = @thread
       )
       ORDER BY created_at DESC, ord DESC, seq DESC
       LIMIT @limit`,
    )
    .all({ thread, limit }) as {
    src: string;
    created_at: string;
    key: string;
  }[];
  const one = (sql: string, key: string) => db.prepare(sql).get(key);
  return rows.reverse().map(({ src, created_at: at, key }) => {
    if (src === "message") {
      const row = one("SELECT * FROM messages WHERE id = ?", key);
      return { type: src, at, message: toStored(row as MessageRow) };
    }
    if (src === "audit") {
      const row = one("SELECT * FROM audit WHERE seq = CAST(? AS INT)", key);
      return { type: src, at, entry: toAuditEntry(row as AuditRow) };
    }
    const row = one("SELECT * FROM turns WHERE message_id = ?", key);
    return { type: src, at, turn: toTurn(row as TurnRow) };
  });
}

let db: Database.Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  seedHistory(db);
});
afterEach(() => db.close());

describe("readLog", () => {
  it.each([1, 2, 7, 50, 100, 10_000])(
    "returns the rows of a full sort, limit %i",
    (limit) => {
      expect(readLog(db, { limit })).toEqual(sortedLog(db, null, limit));
      for (const thread of [...THREADS, "none"]) {
        expect(readLog(db, { thread, limit })).toEqual(
          sortedLog(db, thread, limit),
        );
      }
    },
  );

  it("reads each table newest first by its index, without a full scan", () => {
    const plan = plansOf(db, () => readLog(db, { limit: 10 }));
    for (const index of ["messages_created", "audit_created", "turns_created"])
      expect(plan.some((d) => d.includes(index))).toBe(true);
    expect(
      plan.filter((d) => /^SCAN (messages|a|t|audit|turns)$/.test(d)),
    ).toEqual([]);
  });

  it.each([undefined, "t1"])(
    "cuts each part before the merge and once after it, thread %s",
    (thread) => {
      const prepare = vi.spyOn(db, "prepare");
      readLog(db, { ...(thread && { thread }), limit: 10 });
      const merged = prepare.mock.calls
        .map(([sql]) => sql)
        .filter((sql) => sql.includes("UNION ALL"));
      expect(merged).toHaveLength(1);
      // Three parts and the outer cut.
      expect(merged[0]?.match(/LIMIT @limit/g)).toHaveLength(4);
    },
  );

  it("reads one thread through its messages", () => {
    const plan = plansOf(db, () => readLog(db, { thread: "t1" }));
    expect(plan.some((d) => d.includes("messages_thread"))).toBe(true);
    expect(
      plan.filter((d) => /^SCAN (messages|m|a|t|audit|turns)\b/.test(d)),
    ).toEqual([]);
  });
});
