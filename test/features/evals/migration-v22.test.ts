// The evals feature's schema, version 22 (ADR 0168 §2): the ref and the tree a run read its cases from.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  EVALS_MIGRATION,
  EVALS_MIGRATION_V21,
  EVALS_MIGRATION_V22,
} from "../../../src/features/evals/adapters/migration.ts";

type Db = InstanceType<typeof Database>;

const columns = (db: Db, table: string): string[] =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

/** A database as it was at version 21. */
function v21(): Db {
  const db = new Database(":memory:");
  EVALS_MIGRATION.up(db);
  EVALS_MIGRATION_V21.up(db);
  return db;
}

describe("evals migration v22", () => {
  it("is version 22", () => {
    expect(EVALS_MIGRATION_V22.version).toBe(22);
  });

  it("adds ref and tree to eval_runs, also when run twice", () => {
    const db = v21();
    EVALS_MIGRATION_V22.up(db);
    expect(() => EVALS_MIGRATION_V22.up(db)).not.toThrow();
    expect(columns(db, "eval_runs")).toEqual(
      expect.arrayContaining(["ref", "tree", "git_sha", "pid", "host"]),
    );
  });

  it("keeps the rows of a v21 database, with ref and tree NULL", () => {
    const db = v21();
    db.prepare(
      `INSERT INTO eval_runs (id, target, suite, kind, git_sha, trials, status, created_by, started_at)
       VALUES ('run1', 'writer', 's', 'regression', 'abc', 1, 'done', 'me', '2026-01-01T00:00:00Z')`,
    ).run();
    EVALS_MIGRATION_V22.up(db);
    const run = db
      .prepare("SELECT * FROM eval_runs WHERE id = 'run1'")
      .get() as Record<string, unknown>;
    expect(run.git_sha).toBe("abc");
    expect(run.ref).toBeNull();
    expect(run.tree).toBeNull();
  });
});
