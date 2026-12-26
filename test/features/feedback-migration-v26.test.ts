// The feedback feature's schema, version 26 (ADR 0172): the source CHECK also
// allows `agent` and `reaction`, `quote` is a new column, `reaction_reads` is new.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/adapters/sqlite/schema.ts";
import {
  FEEDBACK_MIGRATION,
  FEEDBACK_MIGRATION_V26,
} from "../../src/features/feedback/adapters/migration.ts";
import {
  GIVEN_SOURCES,
  SOURCES,
} from "../../src/features/feedback/domain/values.ts";

type Db = InstanceType<typeof Database>;

const columns = (db: Db, table: string): string[] =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

const insert = (db: Db, id: string, source: string, taskId = `t_${id}`) =>
  db
    .prepare(
      `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
         status, actions_json, created_at, updated_at)
       VALUES (?, ?, 'writer', 'external:me', ?, 'good', '[]', 'noted', '[]',
         '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    )
    .run(id, taskId, source);

/** A database as it was at version 17 to 23: source is user or model. */
function v25(): Db {
  const db = new Database(":memory:");
  FEEDBACK_MIGRATION.up(db);
  return db;
}

describe("feedback migration v26", () => {
  it("is version 26", () => {
    expect(FEEDBACK_MIGRATION_V26.version).toBe(26);
  });

  it("keeps a model row, quote null, and then accepts reaction and agent", () => {
    const db = v25();
    insert(db, "fb_1", "model");
    FEEDBACK_MIGRATION_V26.up(db);
    const row = db.prepare("SELECT * FROM feedback WHERE id = 'fb_1'").get() as
      | Record<string, unknown>
      | undefined;
    expect(row?.source).toBe("model");
    expect(row?.task_id).toBe("t_fb_1");
    expect(row?.quote).toBeNull();
    expect(columns(db, "feedback")).toContain("quote");
    expect(() => insert(db, "fb_2", "reaction")).not.toThrow();
    expect(() => insert(db, "fb_3", "agent")).not.toThrow();
    expect(() => insert(db, "fb_4", "robot")).toThrow();
  });

  it("keeps the unique key on task and giver and the indexes", () => {
    const db = v25();
    FEEDBACK_MIGRATION_V26.up(db);
    insert(db, "fb_1", "user", "t_same");
    expect(() => insert(db, "fb_2", "user", "t_same")).toThrow();
    const names = (db.pragma("index_list(feedback)") as { name: string }[]).map(
      (i) => i.name,
    );
    expect(names).toContain("feedback_agent");
    expect(names).toContain("feedback_triage");
  });

  it("creates reaction_reads", () => {
    const db = v25();
    FEEDBACK_MIGRATION_V26.up(db);
    expect(columns(db, "reaction_reads")).toEqual([
      "key",
      "session",
      "task_id",
      "rating",
      "cost_usd",
      "outcome",
      "created_at",
    ]);
  });

  it("run again is a no-op: rows, quote and reads stay", () => {
    const db = v25();
    insert(db, "fb_1", "user");
    FEEDBACK_MIGRATION_V26.up(db);
    db.prepare(
      "UPDATE feedback SET quote = 'fine, merged' WHERE id = 'fb_1'",
    ).run();
    db.prepare(
      "INSERT INTO reaction_reads (key, session, created_at) VALUES ('s:u1', 's', '2026-01-01T00:00:00Z')",
    ).run();
    expect(() => FEEDBACK_MIGRATION_V26.up(db)).not.toThrow();
    const row = db
      .prepare("SELECT quote FROM feedback WHERE id = 'fb_1'")
      .get();
    expect(row).toEqual({ quote: "fine, merged" });
    expect(
      db.prepare("SELECT count(*) AS n FROM reaction_reads").get(),
    ).toEqual({ n: 1 });
  });

  it("tolerates a table that already allows agent (the reports branch's v25)", () => {
    const db = new Database(":memory:");
    db.exec(`
CREATE TABLE feedback (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, agent TEXT NOT NULL, given_by TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('user', 'model', 'agent')),
  rating TEXT NOT NULL CHECK (rating IN ('good', 'mixed', 'bad')),
  categories_json TEXT NOT NULL, comment TEXT, expected TEXT,
  status TEXT NOT NULL CHECK (status IN
    ('noted', 'new', 'triaging', 'applied', 'handed-off', 'dismissed')),
  triage_task_id TEXT, resolution TEXT, actions_json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (task_id, given_by)
);
CREATE INDEX feedback_agent ON feedback (agent, created_at);
CREATE INDEX feedback_triage ON feedback (triage_task_id);
`);
    insert(db, "fb_1", "agent");
    FEEDBACK_MIGRATION_V26.up(db);
    const row = db.prepare("SELECT source, quote FROM feedback").get();
    expect(row).toEqual({ source: "agent", quote: null });
    expect(() => insert(db, "fb_2", "reaction")).not.toThrow();
  });

  it("a fresh store is at user_version 28 and takes a reaction row", () => {
    const db = openDatabase(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(28);
    expect(() => insert(db, "fb_1", "reaction")).not.toThrow();
    expect(columns(db, "feedback")).toContain("quote");
  });

  it("outside callers give user or model, never reaction or agent", () => {
    expect([...GIVEN_SOURCES]).toEqual(["user", "model"]);
    expect(SOURCES).toEqual(
      expect.arrayContaining(["user", "model", "agent", "reaction"]),
    );
  });
});
