// The findings, proposals and conclusions the evals team writes (ADR 0162 §6, E4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import type {
  FindingRecord,
  ProposalRecord,
} from "../../../src/features/evals/ports/store.ts";

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let store: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
});
afterEach(() => db.close());

const finding = (o: Partial<FindingRecord> = {}): FindingRecord => ({
  id: "f_1",
  taskId: "t_1",
  target: "builder",
  label: "wrong-tool",
  note: null,
  by: "eval-designer",
  at: "2026-12-19T10:00:00.000Z",
  ...o,
});

const run = (id: string, startedAt: string, costUsd = 0) => ({
  id,
  target: "builder",
  suite: "regression",
  kind: "regression" as const,
  gitSha: null,
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd,
  createdBy: "human",
  startedAt,
  endedAt: null,
  pid: null,
  host: null,
});

describe("findings", () => {
  it("given three findings, when read, then newest first", () => {
    store.addFinding(finding({ id: "f_1", at: "2026-12-19T10:00:00.000Z" }));
    store.addFinding(finding({ id: "f_2", at: "2026-12-19T12:00:00.000Z" }));
    store.addFinding(finding({ id: "f_3", at: "2026-12-19T11:00:00.000Z" }));
    expect(store.findings({}).map((f) => f.id)).toEqual(["f_2", "f_3", "f_1"]);
  });

  it("keeps the note and tells a finding without one", () => {
    store.addFinding(finding({ id: "f_1", note: "ran rm twice" }));
    store.addFinding(finding({ id: "f_2" }));
    const [second, first] = store.findings({});
    expect(first?.note).toBe("ran rm twice");
    expect(second?.note).toBeNull();
  });

  it("honours target, label, since and limit", () => {
    store.addFinding(finding({ id: "f_1", at: "2026-12-18T10:00:00.000Z" }));
    store.addFinding(finding({ id: "f_2", label: "no-plan" }));
    store.addFinding(finding({ id: "f_3", target: "reviewer" }));
    store.addFinding(finding({ id: "f_4", at: "2026-12-19T11:00:00.000Z" }));
    expect(store.findings({ label: "no-plan" }).map((f) => f.id)).toEqual([
      "f_2",
    ]);
    expect(store.findings({ target: "reviewer" }).map((f) => f.id)).toEqual([
      "f_3",
    ]);
    expect(
      store.findings({ since: "2026-12-19T00:00:00.000Z" }).map((f) => f.id),
    ).toEqual(["f_4", "f_3", "f_2"]);
    expect(store.findings({ limit: 2 }).map((f) => f.id)).toEqual([
      "f_4",
      "f_3",
    ]);
  });
});

describe("conclusions", () => {
  it("given a run, when setConclusions, then getRun shows the text", () => {
    store.createRun(run("e_1", "2026-12-19T10:00:00.000Z"));
    expect(store.getRun("e_1")?.conclusions).toBeUndefined();
    store.setConclusions("e_1", "judge too lenient on sourced-claims");
    expect(store.getRun("e_1")?.conclusions).toBe(
      "judge too lenient on sourced-claims",
    );
  });
});

describe("proposals", () => {
  const proposal = (o: Partial<ProposalRecord> = {}): ProposalRecord => ({
    id: "p_1",
    target: "builder",
    findings: ["f_1", "f_2"],
    change: "Run the tests before the commit",
    evidence: ["e_1"],
    status: "approved",
    taskId: "t_9",
    beforeRun: "e_1",
    afterRun: null,
    outcome: null,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
    ...o,
  });

  it("round-trips a proposal with its lists", () => {
    store.addProposal(proposal());
    expect(store.getProposal("p_1")).toEqual(proposal());
    expect(store.getProposal("nope")).toBeNull();
  });

  it("records an outcome with the run that decided it", () => {
    store.addProposal(proposal());
    store.setProposalOutcome("p_1", {
      status: "confirmed",
      afterRun: "e_2",
      outcome: "pass^3 rose from 0.4 to 0.9",
      updatedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(store.getProposal("p_1")).toMatchObject({
      status: "confirmed",
      afterRun: "e_2",
      outcome: "pass^3 rose from 0.4 to 0.9",
      updatedAt: "2026-12-20T10:00:00.000Z",
    });
  });

  it("lists newest first, by target and status", () => {
    store.addProposal(proposal({ id: "p_1" }));
    store.addProposal(
      proposal({
        id: "p_2",
        target: "reviewer",
        createdAt: "2026-12-19T11:00:00.000Z",
      }),
    );
    store.setProposalOutcome("p_1", {
      status: "refuted",
      afterRun: "e_2",
      outcome: "no change",
      updatedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(store.listProposals().map((p) => p.id)).toEqual(["p_2", "p_1"]);
    expect(
      store.listProposals({ target: "reviewer" }).map((p) => p.id),
    ).toEqual(["p_2"]);
    expect(store.listProposals({ status: "refuted" }).map((p) => p.id)).toEqual(
      ["p_1"],
    );
  });
});

describe("runCosts", () => {
  it("gives the start and cost of each run since a time, oldest first", () => {
    store.createRun(run("e_1", "2026-12-01T10:00:00.000Z", 1));
    store.createRun(run("e_2", "2026-12-18T10:00:00.000Z", 2.5));
    store.createRun(run("e_3", "2026-12-19T10:00:00.000Z", 0.5));
    expect(store.runCosts()).toEqual([
      { startedAt: "2026-12-01T10:00:00.000Z", costUsd: 1 },
      { startedAt: "2026-12-18T10:00:00.000Z", costUsd: 2.5 },
      { startedAt: "2026-12-19T10:00:00.000Z", costUsd: 0.5 },
    ]);
    expect(store.runCosts("2026-12-10T00:00:00.000Z")).toEqual([
      { startedAt: "2026-12-18T10:00:00.000Z", costUsd: 2.5 },
      { startedAt: "2026-12-19T10:00:00.000Z", costUsd: 0.5 },
    ]);
  });
});
