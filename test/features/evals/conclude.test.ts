// conclude_run, record_finding and list_findings over the store (ADR 0162 §6, E4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import {
  concludeRun,
  listFindings,
  parseConcludeRun,
  parseListFindings,
  parseRecordFinding,
  recordFinding,
} from "../../../src/features/evals/app/findings.ts";

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let store: SqliteEvals;
const NOW = "2026-12-19T10:00:00.000Z";
const clock = { now: () => Date.parse("2026-12-20T10:00:00.000Z") };

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
  store.createRun({
    id: "e_2",
    target: "builder",
    suite: "regression",
    kind: "regression",
    gitSha: null,
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "eval-lead",
    startedAt: NOW,
    endedAt: null,
    pid: null,
    host: null,
  });
  store.addProposal({
    id: "p_1",
    target: "builder",
    findings: ["f_1"],
    change: "x",
    evidence: ["e_1"],
    status: "approved",
    taskId: "t_9",
    beforeRun: "e_1",
    afterRun: null,
    outcome: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, thread, input, state, cost_usd, created_at, updated_at)
     VALUES ('t_1', 'builder', 'human', 'task:t_1', 'x', 'completed', 0, ?, ?)`,
  ).run(NOW, NOW);
});
afterEach(() => db.close());

const parse = <T>(made: { action: T } | { error: string }): T => {
  if ("error" in made) throw new Error(made.error);
  return made.action;
};

describe("conclude_run", () => {
  it("given outcome refuted, then the proposal is refuted with after_run and the run has its conclusions", () => {
    const action = parse(
      parseConcludeRun({
        run_id: "e_2",
        conclusions: "no change in pass^3",
        proposal_id: "p_1",
        outcome: "refuted",
      }),
    );
    expect(concludeRun({ store, clock }, action)).toEqual({
      runId: "e_2",
      proposalId: "p_1",
      status: "refuted",
    });
    expect(store.getRun("e_2")?.conclusions).toBe("no change in pass^3");
    expect(store.getProposal("p_1")).toMatchObject({
      status: "refuted",
      afterRun: "e_2",
      outcome: "no change in pass^3",
      updatedAt: "2026-12-20T10:00:00.000Z",
    });
  });

  it("given no proposal, then only the run changes", () => {
    const action = parse(
      parseConcludeRun({ run_id: "e_2", conclusions: "judge too lenient" }),
    );
    expect("error" in concludeRun({ store, clock }, action)).toBe(false);
    expect(store.getRun("e_2")?.conclusions).toBe("judge too lenient");
    expect(store.getProposal("p_1")?.status).toBe("approved");
  });

  it("is an error for a run or a proposal that does not exist, and writes nothing", () => {
    const noRun = parse(parseConcludeRun({ run_id: "e_x", conclusions: "c" }));
    expect(concludeRun({ store, clock }, noRun)).toEqual({
      error: expect.stringContaining("e_x"),
    });
    const noProposal = parse(
      parseConcludeRun({
        run_id: "e_2",
        conclusions: "c",
        proposal_id: "p_x",
        outcome: "confirmed",
      }),
    );
    expect(concludeRun({ store, clock }, noProposal)).toEqual({
      error: expect.stringContaining("p_x"),
    });
    expect(store.getRun("e_2")?.conclusions).toBeUndefined();
  });

  it.each([
    ["no run_id", { conclusions: "c" }],
    ["no conclusions", { run_id: "e_2" }],
    [
      "a proposal without an outcome",
      { run_id: "e_2", conclusions: "c", proposal_id: "p_1" },
    ],
    [
      "an outcome without a proposal",
      { run_id: "e_2", conclusions: "c", outcome: "confirmed" },
    ],
    [
      "an unknown outcome",
      { run_id: "e_2", conclusions: "c", proposal_id: "p_1", outcome: "maybe" },
    ],
  ])("refuses %s", (_name, args) => {
    expect("error" in parseConcludeRun(args)).toBe(true);
  });
});

describe("record_finding and list_findings", () => {
  const deps = () => ({
    store,
    ids: { uuid: () => "f_new" },
    clock,
  });

  it("records a finding by the caller, for an existing task", () => {
    const action = parse(
      parseRecordFinding({
        task_id: "t_1",
        target: "builder",
        label: "wrong-tool",
        note: "used rm",
      }),
    );
    expect(recordFinding(deps(), "eval-designer", action)).toEqual({
      id: "f_new",
    });
    expect(store.findings({})).toEqual([
      {
        id: "f_new",
        taskId: "t_1",
        target: "builder",
        label: "wrong-tool",
        note: "used rm",
        by: "eval-designer",
        at: "2026-12-20T10:00:00.000Z",
      },
    ]);
  });

  it("is an error for a task that does not exist", () => {
    const action = parse(
      parseRecordFinding({ task_id: "t_x", target: "builder", label: "l" }),
    );
    expect(recordFinding(deps(), "eval-designer", action)).toEqual({
      error: expect.stringContaining("t_x"),
    });
    expect(store.findings({})).toEqual([]);
  });

  it("refuses a finding without a label", () => {
    expect(
      "error" in parseRecordFinding({ task_id: "t_1", target: "builder" }),
    ).toBe(true);
  });

  it("lists with the filters, a default limit and a bad limit refused", () => {
    store.addFinding({
      id: "f_a",
      taskId: "t_1",
      target: "builder",
      label: "a",
      note: null,
      by: "x",
      at: NOW,
    });
    const action = parse(parseListFindings({ label: "a" }));
    expect(listFindings({ store }, action).map((f) => f.id)).toEqual(["f_a"]);
    expect("error" in parseListFindings({ limit: 0 })).toBe(true);
  });
});
