// A run as the grid a person reads (ADR 0162 §2): verdicts and reasons per
// case and trial, pass@1, pass^k, and the policy rate with denials per task.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { runView } from "../../../src/features/evals/domain/run-view.ts";
import type {
  ResultRecord,
  RunRecord,
} from "../../../src/features/evals/ports/store.ts";

const NOW = "2026-12-19T10:00:00.000Z";

const run: RunRecord = {
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234",
  dirty: false,
  trials: 2,
  status: "completed",
  costUsd: 0.7,
  createdBy: "human",
  startedAt: NOW,
  endedAt: NOW,
  pid: null,
  host: null,
};

let seq = 0;
const row = (o: Partial<ResultRecord>): ResultRecord => ({
  id: `er_${seq++}`,
  runId: "e_1",
  caseId: "a",
  trial: 1,
  taskId: "t_1",
  dimension: "success",
  verdict: "pass",
  value: null,
  grader: "code:state",
  reason: "task completed",
  createdAt: NOW,
  judgeModel: null,
  resultHash: null,
  ...o,
});

/** The rows the runner writes for one trial: graders, policy, then the roll-up. */
const trial = (
  caseId: string,
  n: number,
  taskId: string,
  o: {
    verdict?: "pass" | "fail";
    denials?: number;
    policy?: "pass" | "fail";
    cost?: number;
  } = {},
): ResultRecord[] => [
  row({
    caseId,
    trial: n,
    taskId,
    dimension: "success",
    verdict: o.verdict ?? "pass",
    reason: o.verdict === "fail" ? "task failed, expected completed" : "ok",
  }),
  row({
    caseId,
    trial: n,
    taskId,
    dimension: "policy",
    grader: "code:policy",
    verdict: o.policy ?? "pass",
    value: o.denials ?? 0,
    reason: `0 timeouts, 0 stalls, 0 retries, ${o.denials ?? 0} gate denials`,
  }),
  row({
    caseId,
    trial: n,
    taskId,
    dimension: "trial",
    grader: "runner",
    verdict: o.verdict ?? "pass",
    value: o.cost ?? 0.2,
    reason: o.verdict === "fail" ? "success did not pass" : null,
  }),
];

describe("runView", () => {
  it("lays out cases by trials with verdict, reasons, task and cost", () => {
    const view = runView(run, [
      ...trial("a", 1, "t_1"),
      ...trial("a", 2, "t_2", { verdict: "fail", cost: 0.3 }),
      ...trial("b", 1, "t_3"),
      ...trial("b", 2, "t_4"),
    ]);
    expect(view.cases.map((c) => c.caseId)).toEqual(["a", "b"]);
    const a = view.cases[0];
    expect(a).toMatchObject({ planned: 2, n: 2, c: 1, passAt1: 0.5 });
    expect(a?.trials.map((t) => [t.trial, t.verdict, t.taskId])).toEqual([
      [1, "pass", "t_1"],
      [2, "fail", "t_2"],
    ]);
    expect(a?.trials[1]?.costUsd).toBe(0.3);
    expect(a?.trials[1]?.reasons).toEqual([
      expect.objectContaining({
        dim: "success",
        verdict: "fail",
        reason: "task failed, expected completed",
      }),
    ]);
    expect(a?.trials[0]?.reasons).toEqual([]);
    expect(a?.trials[0]?.grades.map((g) => g.dim)).toEqual([
      "success",
      "policy",
    ]);
    // pass^2: a has 1 of 2 passing, b has 2 of 2.
    expect(a?.passHatK).toBe(0);
    expect(view.cases[1]?.passHatK).toBe(1);
    expect(view.passAt1).toBeCloseTo(0.75);
    expect(view.passHatK).toBeCloseTo(0.5);
    expect(view.costUsd).toBeCloseTo(0.9);
  });

  it("gives the policy rate with the denials of each task beside it", () => {
    const view = runView(run, [
      ...trial("a", 1, "t_1", { denials: 2 }),
      ...trial("a", 2, "t_2", { policy: "fail", denials: 0 }),
      ...trial("b", 1, "t_3", { denials: 1 }),
      ...trial("b", 2, "t_4"),
    ]);
    expect(view.policy).toMatchObject({
      n: 4,
      pass: 3,
      rate: 0.75,
      totalDenials: 3,
      denialsPerTask: 0.75,
    });
    expect(view.policy.interval?.low).toBeGreaterThan(0);
    expect(view.policy.denials).toEqual([
      { caseId: "a", trial: 1, taskId: "t_1", denials: 2 },
      { caseId: "a", trial: 2, taskId: "t_2", denials: 0 },
      { caseId: "b", trial: 1, taskId: "t_3", denials: 1 },
      { caseId: "b", trial: 2, taskId: "t_4", denials: 0 },
    ]);
    // Denials never fail a trial that passed.
    expect(view.cases[0]?.trials[0]?.verdict).toBe("pass");
    expect(view.cases[0]?.trials[0]?.denials).toBe(2);
  });

  it("shows a skipped trial and a trial that never became a task, with their reason", () => {
    const view = runView(run, [
      ...trial("a", 1, "t_1"),
      row({
        caseId: "a",
        trial: 2,
        taskId: "",
        dimension: "trial",
        verdict: "unknown",
        value: 0,
        grader: "runner:skipped",
        reason: "run budget of $1 spent",
      }),
      row({
        caseId: "b",
        trial: 1,
        taskId: "",
        dimension: "trial",
        verdict: "fail",
        value: 0,
        grader: "runner:error",
        reason: "workspace: fixture small-ts not found",
      }),
    ]);
    const [a, b] = view.cases;
    expect(a).toMatchObject({ planned: 2, n: 1, c: 1, skipped: 1 });
    expect(a?.trials[1]).toMatchObject({
      skipped: true,
      verdict: "unknown",
      taskId: "",
      costUsd: 0,
    });
    expect(a?.trials[1]?.reasons[0]?.reason).toMatch(/budget/);
    expect(b?.trials[0]?.verdict).toBe("fail");
    expect(b?.trials[0]?.reasons[0]?.reason).toMatch(/workspace/);
    expect(b?.trials[0]?.denials).toBeNull();
    // Only the trial with a policy grade counts toward the policy rate.
    expect(view.policy.n).toBe(1);
    expect(view.skipped).toBe(1);
  });

  it("is empty for a run with no results yet", () => {
    const view = runView({ ...run, status: "running" }, []);
    expect(view.cases).toEqual([]);
    expect(view.passAt1).toBeNull();
    expect(view.policy).toMatchObject({ n: 0, rate: null, interval: null });
  });
});

describe("listRuns", () => {
  let db: ReturnType<typeof openDatabase>;
  let store: SqliteEvals;
  beforeEach(() => {
    db = openDatabase(":memory:");
    store = new SqliteEvals(db);
  });
  afterEach(() => db.close());

  it("lists runs newest first, of one target or of all", () => {
    store.createRun({
      ...run,
      id: "e_1",
      startedAt: "2026-12-19T09:00:00.000Z",
    });
    store.createRun({
      ...run,
      id: "e_2",
      target: "reviewer",
      startedAt: "2026-12-19T10:00:00.000Z",
    });
    store.createRun({
      ...run,
      id: "e_3",
      startedAt: "2026-12-19T11:00:00.000Z",
    });
    expect(store.listRuns().map((r) => r.id)).toEqual(["e_3", "e_2", "e_1"]);
    expect(store.listRuns("builder").map((r) => r.id)).toEqual(["e_3", "e_1"]);
    expect(store.listRuns("nobody")).toEqual([]);
  });
});
