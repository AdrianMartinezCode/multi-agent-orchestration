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
});
