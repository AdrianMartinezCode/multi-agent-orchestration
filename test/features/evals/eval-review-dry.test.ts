// A dry run of the eval-review workflow (ADR 0162 §6, E4 piece 4): the repo's
// real definitions and rules, a temp database and an eval-lead on a scripted
// model, so nothing is spent. The lead reads, records, concludes and makes one
// propose_change call of two items; the gate asks once, nothing is written
// until the human's grant, and the replay records both proposals and their tasks.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../../src/adapters/definitions/definitions.ts";
import { workflowSteps } from "../../../src/adapters/definitions/workflows.ts";
import { FakeModel } from "../../../src/adapters/fake/fake-model.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { decideApproval } from "../../../src/core/app/approvals.ts";
import { Dispatcher } from "../../../src/core/app/dispatcher.ts";
import { NativeRunner } from "../../../src/core/app/loop.ts";
import {
  liveRuns,
  type RunStarter,
  setRunStarter,
} from "../../../src/features/evals/adapters/run-tool.ts";
import { systemClock } from "../../clock.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";

const { toolCall, text } = FakeModel;
const ROOT = join(import.meta.dirname, "..", "..", "..");
const AGENTS = join(ROOT, "agents");
const NOW = "2026-12-19T10:00:00.000Z";

let dir: string;
let store: SqliteStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eval-review-dry-"));
  store = new SqliteStore(join(dir, "agents.db"));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the eval-review workflow files", () => {
  it("loads with nine ordered steps and propose as the only human gate", () => {
    const steps = workflowSteps(join(ROOT, "workflows", "eval-review"), AGENTS);
    expect(steps.map((s) => s.id)).toEqual([
      "scorecards",
      "weakest",
      "error-analysis",
      "findings",
      "cases",
      "runs",
      "conclusions",
      "propose",
      "confirm",
    ]);
    expect(steps.filter((s) => s.gate === "human").map((s) => s.id)).toEqual([
      "propose",
    ]);
  });
});

const ARGS = {
  proposals: [
    {
      target: "builder",
      change: "Run the tests before the commit",
      findings: ["f_1"],
      evidence_runs: ["e_1"],
    },
    {
      target: "researcher",
      change: "Cite a source for each claim",
      findings: ["f_2"],
      evidence_runs: ["e_1"],
    },
  ],
  case_changes: {
    branch: "agent/eval-designer@t_1",
    files: ["agents/builder/evals/regression/tests-first.md"],
  },
};

/** One tool call per model request, in order; text once the script is spent. */
const SCRIPT = [
  toolCall("get_scorecard", {}),
  toolCall("record_finding", {
    task_id: "t_dry00001",
    target: "builder",
    label: "FM-3.3",
    note: "It did not run the tests.",
  }),
  toolCall("conclude_run", { run_id: "e_1", conclusions: "pass@1 is low" }),
  toolCall("propose_change", ARGS),
];

function seed() {
  store.tasks.create({
    id: "t_dry00001",
    agent: "builder",
    requestedBy: "human",
    input: "Add slugify",
  });
  store.tasks.setState("t_dry00001", "working");
  store.tasks.setState("t_dry00001", "completed", { result: "done" });
  store.evals.createRun({
    id: "e_1",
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
}

function setup(script = SCRIPT) {
  // The call after the last step ends the turn on the ask; the one after the
  // grant repeats the batch.
  const fake = new FakeModel((_req, call) => {
    const step = call === script.length + 1 ? script.at(-1) : script[call];
    return [step ?? text("end of turn")];
  });
  const gate = prolog(AGENTS, {
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  }).gate;
  const native = new NativeRunner({
    clock: systemClock,
    store,
    gate,
    models: () => fake,
    ...hostPorts,
    definitions: fsDefinitions(AGENTS),
  });
  const agent = new Agent({
    dir: join(AGENTS, "eval-lead"),
    memoryRoot: join(dir, "memory"),
  });
  const runner = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => (id === "eval-lead" ? agent : undefined),
    // The real eval-lead runs on claude-sdk; the dry run answers for it.
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const sums = () => {
  const db = new Database(join(dir, "agents.db"), { readonly: true });
  try {
    return {
      tasks: db.prepare("SELECT COALESCE(SUM(cost_usd), 0) c FROM tasks").get(),
      runs: db
        .prepare("SELECT COALESCE(SUM(cost_usd), 0) c FROM eval_runs")
        .get(),
    };
  } finally {
    db.close();
  }
};

// The flow of ADR 0168: the lead samples its own tasks, reads the label queue
// and a trace, runs the designer's unmerged cases by ref, cancels its own run
// only, and asks for the cases alone. Each tool goes through the real gate. A turn takes
// five tool rounds, so the flow is two turns: reads and a run, then the batch.
const BRANCH = "agent/eval-designer@t_1";
const READS = [
  toolCall("list_label_queue", { limit: 3 }),
  toolCall("sample_tasks", { target: "builder", n: 5 }),
  toolCall("get_task_trace", { task_id: "t_dry00002", offset: 0 }),
  toolCall("run_eval", { target: "builder", ref: BRANCH }),
  toolCall("cancel_eval_run", { run_id: "e_live" }),
];
const CASES = [
  toolCall("cancel_eval_run", { run_id: "e_other" }),
  toolCall("propose_change", {
    case_changes: {
      branch: BRANCH,
      files: ["agents/builder/evals/regression/tests-first.md"],
    },
  }),
];

const runRow = (id: string, createdBy: string) => ({
  id,
  target: "builder",
  suite: "regression",
  kind: "regression" as const,
  gitSha: null,
  dirty: false,
  trials: 1,
  status: "running" as const,
  costUsd: 0,
  createdBy,
  startedAt: NOW,
  endedAt: null,
  pid: null,
  host: null,
});

/** The audit decisions of one action, in order. */
const decisions = (action: string) =>
  store
    .log()
    .flatMap((r) =>
      r.type === "audit" && r.entry.action === action ? [r.entry.decision] : [],
    );

/** The tool results the model was given, in call order. */
const resultsOf = (fake: FakeModel) =>
  (fake.requests.at(-1)?.messages ?? [])
    .filter((m) => m.role === "tool")
    .map((m) => m.content);

const tell = () =>
  store.enqueue({
    thread: "t1",
    from: "human",
    to: "eval-lead",
    kind: "tell",
    body: "Run the eval-review workflow for the past week.",
    hops: 0,
  });

describe("a dry eval-review turn on the flow of ADR 0168", () => {
  let stopped: string[];
  let started: Parameters<RunStarter>[];
  beforeEach(() => {
    stopped = [];
    started = [];
    seed();
    store.tasks.create({
      id: "t_dry00002",
      agent: "builder",
      requestedBy: "human",
      input: "Add titleCase",
    });
    store.tasks.setState("t_dry00002", "working");
    store.tasks.setState("t_dry00002", "failed", { error: "tests failed" });
    store.evals.createRun(runRow("e_live", "eval-lead"));
    store.evals.createRun(runRow("e_other", "human"));
    liveRuns.set("e_live", () => stopped.push("e_live"));
    liveRuns.set("e_other", () => stopped.push("e_other"));
    setRunStarter((target, opts) => {
      started.push([target, opts]);
      return { runId: "e_new" };
    });
  });
  afterEach(() => {
    setRunStarter(null);
    liveRuns.clear();
  });

  it("samples tasks, reads the queue and a trace, runs a branch by ref and stops its own run", async () => {
    const { runner, fake } = setup(READS);
    tell();
    await runner.runOnce();

    // Every call went through the gate and was allowed: none asks or is denied.
    expect(decisions("eval_read")).toEqual(["allow", "allow", "allow"]);
    expect(decisions("run_eval")).toEqual(["allow"]);
    expect(decisions("cancel_eval_run")).toEqual(["allow"]);

    const results = resultsOf(fake);
    expect(JSON.parse(results[0] as string)).toMatchObject({ total: 0 });
    const sample = JSON.parse(results[1] as string) as {
      tasks: { id: string; signals: string[] }[];
    };
    expect(sample.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "t_dry00002", signals: ["failed"] }),
        expect.objectContaining({ id: "t_dry00001", signals: ["contrast"] }),
      ]),
    );
    expect(JSON.parse(results[2] as string)).toMatchObject({
      taskId: "t_dry00002",
      totalSteps: 0,
    });
    // run_eval got the ref and the thread its end message goes to.
    expect(started).toEqual([
      [
        "builder",
        expect.objectContaining({
          ref: BRANCH,
          createdBy: "eval-lead",
          replyThread: "t1",
        }),
      ],
    ]);
    expect(results[3]).toContain("started run e_new");
    expect(results[4]).toContain("canceling run e_live");
    expect(stopped).toEqual(["e_live"]);
  });

  it("stops no run of another agent, then asks once for case changes alone", async () => {
    const { runner, fake } = setup(CASES);
    tell();
    await runner.runOnce();

    expect(resultsOf(fake)[0]).toContain("was not started by you");
    expect(stopped).toEqual([]);

    // The case-only batch asks once and writes nothing before the grant.
    expect(decisions("propose_change")).toEqual(["ask"]);
    const pending = store.approvals.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      agent: "eval-lead",
      action: "propose_change",
    });
    expect(store.evals.listProposals()).toEqual([]);

    decideApproval({ store }, pending[0]?.id as string, true);
    await runner.runOnce(); // the lead calls propose_change again

    // No behaviour proposal, so no task and no row: the grant covers the cases.
    expect(store.evals.listProposals()).toEqual([]);
    expect(
      store.tasks
        .list()
        .map((t) => t.id)
        .sort(),
    ).toEqual(["t_dry00001", "t_dry00002"]);
    expect(store.approvals.pending()).toEqual([]);
    const last = (fake.requests.at(-1)?.messages ?? []).at(-1);
    expect(last?.role === "tool" ? last.content : "").toContain(
      `approved the case changes of branch ${BRANCH}`,
    );
  });
});

describe("a dry eval-review turn of eval-lead", () => {
  it("asks once for the batch, writes nothing, then records both proposals and their tasks after the grant", async () => {
    seed();
    const { runner } = setup();
    store.enqueue({
      thread: "t1",
      from: "human",
      to: "eval-lead",
      kind: "tell",
      body: "Run the eval-review workflow for the past week.",
      hops: 0,
    });
    await runner.runOnce();

    // The reads and writes of the review ran; the batch asks.
    expect(store.evals.findings({ target: "builder" })).toHaveLength(1);
    expect(store.evals.getRun("e_1")?.conclusions).toBe("pass@1 is low");
    const pending = store.approvals.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      agent: "eval-lead",
      action: "propose_change",
      status: "pending",
    });
    const asks = store
      .log()
      .flatMap((r) =>
        r.type === "audit" && r.entry.decision === "ask" ? [r.entry] : [],
      );
    expect(asks).toHaveLength(1);
    expect(asks[0]?.action).toBe("propose_change");
    // Nothing is written before the grant.
    expect(store.evals.listProposals()).toEqual([]);
    expect(store.tasks.list().map((t) => t.id)).toEqual(["t_dry00001"]);
    expect(sums()).toEqual({ tasks: { c: 0 }, runs: { c: 0 } });

    decideApproval({ store }, pending[0]?.id as string, true);
    await runner.runOnce(); // the lead calls propose_change again

    const proposals = store.evals.listProposals();
    expect(proposals).toHaveLength(2);
    expect(proposals.map((p) => p.status)).toEqual(["approved", "approved"]);
    expect(proposals.map((p) => p.beforeRun)).toEqual(["e_1", "e_1"]);
    const made = store.tasks.list().filter((t) => t.id !== "t_dry00001");
    expect(made.map((t) => t.agent).sort()).toEqual(["lead", "ops"]);
    expect(made.every((t) => t.requestedBy === "eval-lead")).toBe(true);
    expect(new Set(proposals.map((p) => p.taskId))).toEqual(
      new Set(made.map((t) => t.id)),
    );
    expect(store.approvals.pending()).toEqual([]);
    expect(sums()).toEqual({ tasks: { c: 0 }, runs: { c: 0 } });
  });
});
