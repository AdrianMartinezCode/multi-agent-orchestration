// Eval trials stay out of scorecards and out of feedback hints (ADR 0162 §2),
// also while the trial's task is still running and has no result row yet.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";

type Db = ReturnType<typeof openDatabase>;

let db: Db;
let store: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
});
afterEach(() => db.close());

function task(
  id: string,
  by: string,
  o: { parent?: string; team?: string } = {},
) {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                        state, team, cost_usd, created_at, updated_at)
     VALUES (?, 'builder', ?, ?, ?, 'do it', 'working', ?, 0, ?, ?)`,
  ).run(
    id,
    by,
    o.parent ?? null,
    `th_${id}`,
    o.team ?? null,
    "2026-12-07T10:00:00.000Z",
    "2026-12-07T10:05:00.000Z",
  );
}

const ids = (scope: Parameters<SqliteEvals["scorecardFacts"]>[0]) =>
  store.scorecardFacts(scope).map((f) => f.id);

describe("scorecards leave out eval trials", () => {
  it("a running trial task (requested_by evals:*, no result row yet) is not counted", () => {
    task("t_real", "human");
    task("t_trial", "evals:e_1");
    expect(ids({ kind: "agent", id: "builder" })).toEqual(["t_real"]);
  });

  it("a task below a trial is left out too, for the agent that took the subtask", () => {
    task("t_real", "human");
    task("t_trial", "evals:e_1");
    task("t_sub", "lead", { parent: "t_trial" });
    expect(ids({ kind: "agent", id: "builder" })).toEqual(["t_real"]);
  });

  it("a team's trial tree is not a scored root", () => {
    task("t_real", "human", { team: "dev" });
    task("t_trial", "evals:e_1", { team: "dev" });
    task("t_sub", "lead", { parent: "t_trial", team: "dev" });
    expect(ids({ kind: "team", id: "dev" })).toEqual(["t_real"]);
  });

  it("a requester that only starts with evals is still scored", () => {
    task("t_a", "evalsmith");
    expect(ids({ kind: "agent", id: "builder" })).toEqual(["t_a"]);
  });

  it("a judge task (eval-judge, requested by evals:<run> or evals:judge) is not in the judge's scorecard", () => {
    for (const [id, by] of [
      ["j_1", "evals:e_1"],
      ["j_2", "evals:judge"],
    ] as const) {
      task(id, by);
      db.prepare("UPDATE tasks SET agent = 'eval-judge' WHERE id = ?").run(id);
    }
    expect(ids({ kind: "agent", id: "eval-judge" })).toEqual([]);
  });
});

describe("the verdict cache query", () => {
  const row = (
    id: string,
    o: Partial<Parameters<SqliteEvals["addResult"]>[0]> = {},
  ) =>
    store.addResult({
      id,
      runId: null,
      caseId: "c",
      trial: 1,
      taskId: "t_1",
      dimension: "overall",
      verdict: "pass",
      value: null,
      grader: "judge:overall@abc",
      reason: "ok",
      createdAt: "2026-12-19T10:00:00.000Z",
      judgeModel: "groq-oss",
      resultHash: "h1",
      ...o,
    });
  const hit = () =>
    store.cachedVerdict("judge:overall@abc", "t_1", "groq-oss", "h1");

  it("finds the row of the same grader, task, model and result hash", () => {
    row("er_1");
    expect(hit()?.id).toBe("er_1");
  });

  it("misses on another grader sha, task, model or result hash", () => {
    row("er_1");
    expect(
      store.cachedVerdict("judge:overall@def", "t_1", "groq-oss", "h1"),
    ).toBeNull();
    expect(
      store.cachedVerdict("judge:overall@abc", "t_2", "groq-oss", "h1"),
    ).toBeNull();
    expect(
      store.cachedVerdict("judge:overall@abc", "t_1", "other", "h1"),
    ).toBeNull();
    expect(
      store.cachedVerdict("judge:overall@abc", "t_1", "groq-oss", "h2"),
    ).toBeNull();
  });

  it("never returns an unknown row, and returns the latest pass or fail one", () => {
    row("er_1", { verdict: "unknown" });
    expect(hit()).toBeNull();
    row("er_2", { verdict: "fail", createdAt: "2026-12-19T11:00:00.000Z" });
    row("er_3", { verdict: "unknown", createdAt: "2026-12-19T12:00:00.000Z" });
    expect(hit()?.id).toBe("er_2");
  });
});
