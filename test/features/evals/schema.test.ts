// The evals feature's schema, versions 20 and 21 (ADR 0162 §6; v21 in migration-v21.test.ts).
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { isDbTable } from "../../../src/core/shared/db-tables.ts";
import { EVALS_MIGRATION } from "../../../src/features/evals/adapters/out/sqlite/migration.ts";

const columns = (
  db: ReturnType<typeof openDatabase>,
  table: string,
): string[] =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

describe("evals schema", () => {
  it("a fresh store has the five tables at the newest user_version", () => {
    const db = openDatabase(":memory:");
    expect(db.pragma("user_version", { simple: true })).toBe(35);
    expect(columns(db, "eval_runs")).toEqual([
      "id",
      "target",
      "suite",
      "kind",
      "git_sha",
      "dirty",
      "trials",
      "status",
      "cost_usd",
      "created_by",
      "started_at",
      "ended_at",
      "conclusions",
      "pid",
      "host",
      "ref",
      "tree",
    ]);
    expect(columns(db, "eval_results")).toEqual([
      "id",
      "run_id",
      "case_id",
      "trial",
      "task_id",
      "dimension",
      "verdict",
      "value",
      "grader",
      "reason",
      "created_at",
      "judge_model",
      "result_hash",
    ]);
    expect(columns(db, "eval_labels")).toEqual([
      "id",
      "task_id",
      "rubric",
      "verdict",
      "by",
      "split",
      "at",
      "rubric_sha",
      "model",
    ]);
    expect(columns(db, "eval_findings")).toEqual([
      "id",
      "task_id",
      "target",
      "label",
      "note",
      "by",
      "at",
    ]);
    expect(columns(db, "eval_proposals")).toEqual([
      "id",
      "target",
      "findings_json",
      "change",
      "evidence_json",
      "status",
      "task_id",
      "before_run",
      "after_run",
      "outcome",
      "created_at",
      "updated_at",
    ]);
    db.close();
  });

  it("runs the migration twice without error", () => {
    const db = openDatabase(":memory:");
    expect(() => EVALS_MIGRATION.up(db)).not.toThrow();
    expect(EVALS_MIGRATION.version).toBe(20);
    db.close();
  });

  it("checks verdicts and one label per task, rubric and giver", () => {
    const db = openDatabase(":memory:");
    const label = db.prepare(
      `INSERT INTO eval_labels (id, task_id, rubric, verdict, by, split, at)
       VALUES (?, 't_1', 'overall', 'pass', 'human', 'dev', 'x')`,
    );
    label.run("l1");
    expect(() => label.run("l2")).toThrow(/UNIQUE/);
    expect(() =>
      db
        .prepare(
          `INSERT INTO eval_results (id, case_id, trial, task_id, dimension, verdict, grader, created_at)
           VALUES ('r1', 'c', 0, 't_1', 'success', 'maybe', 'code:state', 'x')`,
        )
        .run(),
    ).toThrow(/CHECK/);
    db.close();
  });

  it("lets the Database tab read the eval tables", () => {
    for (const t of [
      "eval_runs",
      "eval_results",
      "eval_labels",
      "eval_findings",
      "eval_proposals",
    ]) {
      expect(isDbTable(t)).toBe(true);
    }
  });
});
