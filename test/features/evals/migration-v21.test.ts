// The evals feature's schema, version 21: the judge's columns and index.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import {
  EVALS_MIGRATION,
  EVALS_MIGRATION_V21,
} from "../../../src/features/evals/adapters/out/sqlite/migration.ts";

type Db = InstanceType<typeof Database>;

const columns = (db: Db, table: string): string[] =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

/** A database as it was at version 20. */
function v20(): Db {
  const db = new Database(":memory:");
  EVALS_MIGRATION.up(db);
  return db;
}

describe("evals migration v21", () => {
  it("is version 21", () => {
    expect(EVALS_MIGRATION_V21.version).toBe(21);
  });

  it("adds the columns and keeps the old ones, also when run twice", () => {
    const db = v20();
    const before = columns(db, "eval_results");
    EVALS_MIGRATION_V21.up(db);
    expect(() => EVALS_MIGRATION_V21.up(db)).not.toThrow();
    const results = columns(db, "eval_results");
    expect(results).toEqual(expect.arrayContaining(before));
    expect(results).toContain("judge_model");
    expect(results).toContain("result_hash");
    const runs = columns(db, "eval_runs");
    expect(runs).toContain("pid");
    expect(runs).toContain("host");
    expect(runs).toContain("conclusions");
  });

  it("indexes eval_results on task_id and grader", () => {
    const db = v20();
    EVALS_MIGRATION_V21.up(db);
    const indexes = db.pragma("index_list(eval_results)") as { name: string }[];
    const found = indexes.some((ix) => {
      const cols = (
        db.pragma(`index_info(${ix.name})`) as { name: string }[]
      ).map((c) => c.name);
      return cols[0] === "task_id" && cols[1] === "grader";
    });
    expect(found).toBe(true);
  });

  it("keeps the rows of a v20 database, with the new columns NULL", () => {
    const db = v20();
    db.prepare(
      `INSERT INTO eval_results (id, run_id, case_id, trial, task_id, dimension, verdict, grader, created_at)
       VALUES ('r1', NULL, 'c', 1, 't_1', 'd', 'pass', 'judge', '2026-01-01T00:00:00Z')`,
    ).run();
    db.prepare(
      `INSERT INTO eval_runs (id, target, suite, kind, trials, status, created_by, started_at)
       VALUES ('run1', 'writer', 's', 'regression', 1, 'done', 'me', '2026-01-01T00:00:00Z')`,
    ).run();
    EVALS_MIGRATION_V21.up(db);
    const row = db
      .prepare("SELECT * FROM eval_results WHERE id = 'r1'")
      .get() as Record<string, unknown>;
    expect(row.task_id).toBe("t_1");
    expect(row.verdict).toBe("pass");
    expect(row.judge_model).toBeNull();
    expect(row.result_hash).toBeNull();
    const run = db
      .prepare("SELECT * FROM eval_runs WHERE id = 'run1'")
      .get() as Record<string, unknown>;
    expect(run.target).toBe("writer");
    expect(run.pid).toBeNull();
    expect(run.host).toBeNull();
  });

  it("a fresh store has the new columns (at the newest user_version)", () => {
    const db = openDatabase(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(35);
    expect(columns(db, "eval_results")).toEqual(
      expect.arrayContaining(["judge_model", "result_hash"]),
    );
    expect(columns(db, "eval_runs")).toEqual(
      expect.arrayContaining(["pid", "host"]),
    );
  });
});
