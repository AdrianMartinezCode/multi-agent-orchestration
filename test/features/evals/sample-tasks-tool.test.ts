// The sample_tasks tool (ADR 0168 §1): read-only task ids of an agent or team,
// weighted to failure signals, from the stored tasks; never a held-out trial.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import type { ChainContext } from "../../../src/core/app/chain/types.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { EVALS_TEAM_TOOLS } from "../../../src/features/evals/adapters/team-tools.ts";
import type { FeatureTool } from "../../../src/features/types.ts";

const NOW = "2026-12-19T10:00:00.000Z";
type Db = ReturnType<typeof openDatabase>;
let db: Db;
let evals: SqliteEvals;
let seq = 0;

beforeEach(() => {
  db = openDatabase(":memory:");
  evals = new SqliteEvals(db);
  seq = 0;
});
afterEach(() => db.close());

const tool = (): FeatureTool => {
  const t = EVALS_TEAM_TOOLS.find((x) => x.name === "sample_tasks");
  if (!t) throw new Error("no tool sample_tasks");
  return t;
};
const actionOf = (args: Record<string, unknown>) => {
  const made = tool().toAction({ id: "c", name: "sample_tasks", args });
  if ("error" in made) throw new Error(made.error);
  return made.action;
};
const errorOf = (args: Record<string, unknown>) => {
  const made = tool().toAction({ id: "c", name: "sample_tasks", args });
  return "error" in made ? made.error : null;
};

function task(
  id: string,
  o: {
    agent?: string;
    state?: string;
    team?: string;
    by?: string;
    parent?: string;
    created?: string;
  } = {},
) {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                        state, team, cost_usd, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'x', ?, ?, 0, ?, ?)`,
  ).run(
    id,
    o.agent ?? "builder",
    o.by ?? "human",
    o.parent ?? null,
    `task:${id}`,
    o.state ?? "completed",
    o.team ?? null,
    o.created ?? new Date(Date.UTC(2026, 11, 10, 10, seq++)).toISOString(),
    NOW,
  );
}

const event = (taskId: string, type: string) =>
  db
    .prepare(
      `INSERT INTO task_events (task_id, seq, type, data_json, created_at)
       VALUES (?, ?, ?, '{}', ?)`,
    )
    .run(taskId, seq++, type, NOW);

function ctx(): ChainContext {
  return {
    spec: { id: "eval-lead" },
    clock: { now: () => Date.parse(NOW) },
    approvals: { store: { tasks: {}, evals } },
    definitions: {
      spec: (id: string) => (id === "builder" ? { id } : null),
      teams: () => ({ teams: [{ id: "dev" }] }),
    },
  } as unknown as ChainContext;
}

const run = (args: Record<string, unknown>) =>
  tool().execute(
    actionOf(args),
    ctx(),
    { decision: "allow", rule: "eval_read/1" } as never,
    {} as never,
  );

describe("sample_tasks: the call", () => {
  it("is an eval_read of op sample, so the gate treats it as a read for the evals team", () => {
    expect(tool().kind).toBe("eval_read");
    expect(tool().term(actionOf({ target: "builder" }), {} as never)).toEqual([
      "eval_read",
      "sample",
    ]);
  });

  it("needs a target and a whole number n from 1 to 50", () => {
    expect(errorOf({})).toMatch(/target/);
    expect(errorOf({ target: "builder", n: 0 })).toMatch(/'n'/);
    expect(errorOf({ target: "builder", n: 51 })).toMatch(/'n'/);
    expect(errorOf({ target: "builder", n: 2.5 })).toMatch(/'n'/);
    expect(errorOf({ target: "builder", n: "ten" })).toMatch(/'n'/);
    expect(errorOf({ target: "builder", n: 10, since: "7d" })).toBeNull();
    expect(errorOf({ target: "builder" })).toBeNull();
  });
});

describe("sample_tasks: what it returns", () => {
  it("returns failed, cancelled, timed out, retried and badly rated tasks, and a contrast one, with each signal", () => {
    task("t_failed", { state: "failed" });
    task("t_cancel", { state: "canceled" });
    task("t_timeout");
    event("t_timeout", "run.timeout");
    task("t_stall");
    event("t_stall", "run.stalled");
    task("t_rated");
    db.prepare(
      `INSERT INTO feedback (id, task_id, agent, given_by, source, rating,
                             categories_json, status, actions_json, created_at, updated_at)
       VALUES ('fb_1', 't_rated', 'builder', 'human', 'user', 'bad', '[]', 'noted', '[]', ?, ?)`,
    ).run(NOW, NOW);
    task("t_ok");
    const out = JSON.parse(run({ target: "builder", n: 10 }));
    const byId = Object.fromEntries(
      out.tasks.map((t: { id: string; signals: string[] }) => [
        t.id,
        t.signals,
      ]),
    );
    expect(byId).toEqual({
      t_failed: ["failed"],
      t_rated: ["rated-below-good"],
      t_cancel: ["cancelled"],
      t_stall: ["stalled"],
      t_timeout: ["timeout"],
      t_ok: ["contrast"],
    });
    expect(out).toMatchObject({ considered: 6, withSignal: 5 });
  });

  it("only returns the target's tasks, and a team's trees by its id", () => {
    task("b1", { state: "failed" });
    task("r1", { agent: "reviewer", state: "failed" });
    task("d1", { agent: "lead", team: "dev", state: "failed" });
    const ids = (target: string) =>
      JSON.parse(run({ target })).tasks.map((t: { id: string }) => t.id);
    expect(ids("builder")).toEqual(["b1"]);
    expect(ids("team:dev")).toEqual(["d1"]);
  });

  it("leaves out held-out trials and the tasks under them, and every other eval trial", () => {
    task("t_real", { state: "failed" });
    task("t_trial", { state: "failed", by: "evals:e_hold" });
    task("t_sub", { state: "failed", by: "builder", parent: "t_trial" });
    task("t_reg", { state: "failed", by: "evals:e_reg" });
    db.prepare(
      `INSERT INTO eval_runs (id, target, suite, kind, trials, status, created_by, started_at)
       VALUES ('e_hold', 'builder', 'holdout', 'regression', 1, 'completed', 'human', ?)`,
    ).run(NOW);
    db.prepare(
      `INSERT INTO eval_results (id, run_id, case_id, trial, task_id, dimension, verdict, grader, created_at)
       VALUES ('er_1', 'e_hold', 'secret', 1, 't_trial', 'success', 'fail', 'code:state', ?)`,
    ).run(NOW);
    const out = run({ target: "builder", n: 10 });
    const ids = JSON.parse(out).tasks.map((t: { id: string }) => t.id);
    expect(ids).toEqual(["t_real"]);
    expect(out).not.toContain("t_trial");
    expect(out).not.toContain("t_sub");
    expect(out).not.toContain("t_reg");
  });

  it("drops tasks before since", () => {
    task("old", { state: "failed", created: "2026-11-01T00:00:00.000Z" });
    task("new", { state: "failed" });
    const ids = JSON.parse(
      run({ target: "builder", since: "2026-12-01" }),
    ).tasks.map((t: { id: string }) => t.id);
    expect(ids).toEqual(["new"]);
  });

  it("gives only ids and signals, never a task's input or result", () => {
    task("t_failed", { state: "failed" });
    db.prepare(
      "UPDATE tasks SET input = 'SECRET-INPUT', result = 'SECRET-RESULT'",
    ).run();
    const out = run({ target: "builder" });
    expect(out).not.toContain("SECRET");
  });

  it("answers an error for a target that is not an agent or team", () => {
    expect(run({ target: "nobody" })).toBe("error: no agent or team 'nobody'");
    expect(run({ target: "team:none" })).toBe(
      "error: no agent or team 'team:none'",
    );
  });
});
