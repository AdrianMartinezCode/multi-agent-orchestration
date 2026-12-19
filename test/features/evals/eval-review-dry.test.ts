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

function setup() {
  // Call 4 ends the turn on the ask; call 5, after the grant, repeats the batch.
  const fake = new FakeModel((_req, call) => {
    const step = call === SCRIPT.length + 1 ? SCRIPT.at(-1) : SCRIPT[call];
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
