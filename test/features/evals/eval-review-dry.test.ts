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
import { FsAgentFolderReader as Agent } from "../../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { FakeModel } from "../../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { CancelEvalRunUseCase } from "../../../src/features/evals/commands/cancel-eval-run/cancel-eval-run.use-case.ts";
import { EvalRunRegistry } from "../../../src/features/evals/commands/start-eval-run/eval-run.registry.ts";
import type { StartEvalRunCommand } from "../../../src/features/evals/commands/start-eval-run/start-eval-run.command.ts";
import type { FeatureUseCases } from "../../../src/features/types.ts";
import {
  dispatcherProcess,
  nativeRunnerModule,
} from "../../../src/main/engine.module.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";
import { enqueue } from "../../support/messages.ts";
import { moveTask, seedTask } from "../../support/seed-task.ts";
import {
  approvalApi,
  decideApproval,
  taskApi,
  taskPorts,
} from "../../support/tasks.ts";
import { withToolCalls } from "../../support/tool-calls.ts";
import { branchRepo, GOOD_CASE } from "./branch-repo.ts";

const { toolCall, text } = FakeModel;
const NOW = "2026-12-19T10:00:00.000Z";

let dir: string;
let store: SqliteDatabase;
/** The server's repo, with the designer's branch `BRANCH`. */
let repo: ReturnType<typeof branchRepo>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eval-review-dry-"));
  store = new SqliteDatabase(join(dir, "agents.db"));
  repo = branchRepo();
  repo.onBranch(BRANCH, { [TESTS_FIRST]: GOOD_CASE });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
  repo.remove();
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
    files: ["agentbus/agents/builder/evals/regression/tests-first.md"],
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
  seedTask(store.tasks, {
    id: "t_dry00001",
    agent: "builder",
    requestedBy: "human",
    input: "Add slugify",
  });
  moveTask(store.tasks, "t_dry00001", "working");
  moveTask(store.tasks, "t_dry00001", "completed", { result: "done" });
  store.evalRuns.create({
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

/** The commands `run_eval` gave, and the runs the server holds. */
let started: StartEvalRunCommand[] = [];
let registry = new EvalRunRegistry();

/** Runs as this server holds them: a start is recorded, a cancel is the real one. */
const liveRuns = (features: FeatureUseCases): FeatureUseCases => ({
  ...features,
  evals: {
    ...features.evals,
    runs: {
      ...features.evals.runs,
      startEvalRun: {
        execute: (command) => {
          started.push(command);
          return { runId: "e_new", done: new Promise(() => {}) };
        },
      },
      cancelEvalRun: new CancelEvalRunUseCase(store.evalRuns, registry, {
        execute: () => Promise.reject(new Error("no trial is in flight")),
      }),
    },
  },
});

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
  const project = fsProject(AGENTS);
  const { native } = nativeRunnerModule(
    withToolCalls(
      {
        clock: systemClock,
        store,
        gate,
        models: { get: () => fake },
        ...hostPorts,
        approvals: approvalApi({ store }),
        tasks: taskApi({
          store,
          gate,
          project,
          clock: systemClock,
          ...hostPorts,
        }),
        ...projectDeps({
          ...project,
          root: { ...project.root, definitionsDir: repo.dir },
        }),
      },
      liveRuns,
    ),
  );
  const agent = new Agent({
    dir: join(AGENTS, "eval-lead"),
    memoryRoot: join(dir, "memory"),
  });
  const runner = dispatcherProcess({
    clock: systemClock,
    store,
    tasks: taskPorts(store),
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
const TESTS_FIRST = "agentbus/agents/builder/evals/regression/tests-first.md";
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
      files: ["agentbus/agents/builder/evals/regression/tests-first.md"],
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
  store.logReader
    .read()
    .flatMap((r) =>
      r.type === "audit" && r.entry.action === action ? [r.entry.decision] : [],
    );

/** The tool results the model was given, in call order. */
const resultsOf = (fake: FakeModel) =>
  (fake.requests.at(-1)?.messages ?? [])
    .filter((m) => m.role === "tool")
    .map((m) => m.content);

const tell = () =>
  enqueue(store, {
    thread: "t1",
    from: "human",
    to: "eval-lead",
    kind: "tell",
    body: "Run the eval-review workflow for the past week.",
    hops: 0,
  });

describe("a dry eval-review turn on the flow of ADR 0168", () => {
  const stopped = () =>
    ["e_live", "e_other"].filter((id) => registry.get(id)?.canceled);
  beforeEach(() => {
    started = [];
    registry = new EvalRunRegistry();
    seed();
    seedTask(store.tasks, {
      id: "t_dry00002",
      agent: "builder",
      requestedBy: "human",
      input: "Add titleCase",
    });
    moveTask(store.tasks, "t_dry00002", "working");
    moveTask(store.tasks, "t_dry00002", "failed", { error: "tests failed" });
    store.evalRuns.create(runRow("e_live", "eval-lead"));
    store.evalRuns.create(runRow("e_other", "human"));
    registry.add("e_live");
    registry.add("e_other");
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
      expect.objectContaining({
        target: "builder",
        ref: BRANCH,
        createdBy: "eval-lead",
        replyThread: "t1",
      }),
    ]);
    expect(results[3]).toContain("started run e_new");
    expect(results[4]).toContain("canceling run e_live");
    expect(stopped()).toEqual(["e_live"]);
  });

  it("stops no run of another agent, then has ops land case changes alone without asking", async () => {
    const { runner, fake } = setup(CASES);
    tell();
    await runner.runOnce();

    expect(resultsOf(fake)[0]).toContain("was not started by you");
    expect(stopped()).toEqual([]);

    // Case changes alone change no agent, so nobody is asked (ADR 0200).
    expect(decisions("propose_change")).toEqual(["allow"]);

    // No behaviour proposal, so no row: the one new task lands the cases.
    expect(store.evalProposals.list()).toEqual([]);
    const made = store.tasks.list().filter((t) => !t.id.startsWith("t_dry"));
    expect(made).toMatchObject([{ agent: "ops", requestedBy: "human" }]);
    const commit = /\b[0-9a-f]{40}\b/.exec(made[0]?.input ?? "")?.[0];
    expect(commit).toBeDefined();
    expect(store.approvals.pending()).toEqual([]);
    const last = (fake.requests.at(-1)?.messages ?? []).at(-1);
    expect(last?.role === "tool" ? last.content : "").toContain(
      `task ${made[0]?.id} for ops lands commit ${commit} of branch ${BRANCH} (1 file(s)) on main; you get no message about it`,
    );
  });
});

describe("propose_change checks what the branch holds before it asks", () => {
  const proposeCases = (
    branch: string,
    file: string,
    proposals: typeof ARGS.proposals = [],
  ) =>
    setup([
      toolCall("propose_change", {
        ...(proposals.length > 0 && { proposals }),
        case_changes: { branch, files: [file] },
      }),
    ]);
  /** A batch that asks: case changes alone do not (ADR 0200). */
  const proposeAsking = () => {
    seed();
    return proposeCases(BRANCH, TESTS_FIRST, ARGS.proposals.slice(0, 1));
  };

  it.each([
    [
      "a rubric without '## Examples'",
      "agentbus/evals/rubrics/tests-first.md",
      "---\nname: tests-first\ndescription: Tests come first.\n---\n## Pass\n## Fail\n## Not a failure\n## Output\n",
      "## Examples",
    ],
    [
      "a bad case file",
      "agentbus/agents/builder/evals/regression/broken.md",
      "no frontmatter at all\n",
      "broken.md",
    ],
  ])("refuses %s on the branch, with no pending approval", async (...row) => {
    const [, file, content, message] = row;
    const branch = "agent/eval-designer@t_2";
    repo.onBranch(branch, { [file]: content });
    const { runner, fake } = proposeCases(branch, file);
    tell();
    await runner.runOnce();

    const result = resultsOf(fake)[0];
    expect(result).toContain("propose_change:");
    expect(result).toContain(message);
    expect(store.approvals.pending()).toEqual([]);
  });

  it("holds the branch's commit in the pending approval's args", async () => {
    const sha = repo.onBranch(BRANCH, {
      [TESTS_FIRST]: `${GOOD_CASE}Then run them.\n`,
    });
    const { runner } = proposeAsking();
    tell();
    await runner.runOnce();

    expect(store.approvals.pending()).toHaveLength(1);
    expect(store.approvals.pending()[0]?.args).toMatchObject({
      caseChanges: { branch: BRANCH, files: [TESTS_FIRST], commit: sha },
    });
  });

  it("asks again when the branch got a commit after the grant", async () => {
    const { runner, fake } = proposeAsking();
    tell();
    await runner.runOnce();
    const first = store.approvals.pending()[0]?.id as string;

    decideApproval({ store, tasks: taskPorts(store) }, first, true);
    repo.onBranch(BRANCH, { [TESTS_FIRST]: `${GOOD_CASE}Changed since.\n` });
    await runner.runOnce(); // the lead makes the same call

    expect(decisions("propose_change")).toEqual(["ask", "ask"]);
    const pending = store.approvals.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).not.toBe(first);
    expect(store.tasks.list().filter((t) => t.agent === "ops")).toEqual([]);
    expect(resultsOf(fake).join("\n")).not.toContain("for ops lands commit");
  });
});

describe("a dry eval-review turn of eval-lead", () => {
  it("asks once for the batch, writes nothing, then records both proposals and their tasks and the landing task after the grant", async () => {
    seed();
    const { runner } = setup();
    enqueue(store, {
      thread: "t1",
      from: "human",
      to: "eval-lead",
      kind: "tell",
      body: "Run the eval-review workflow for the past week.",
      hops: 0,
    });
    await runner.runOnce();

    // The reads and writes of the review ran; the batch asks.
    expect(store.evalFindings.list({ target: "builder" })).toHaveLength(1);
    expect(store.evalRuns.get("e_1")?.conclusions).toBe("pass@1 is low");
    const pending = store.approvals.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      agent: "eval-lead",
      action: "propose_change",
      status: "pending",
    });
    const asks = store.logReader
      .read()
      .flatMap((r) =>
        r.type === "audit" && r.entry.decision === "ask" ? [r.entry] : [],
      );
    expect(asks).toHaveLength(1);
    expect(asks[0]?.action).toBe("propose_change");
    // Nothing is written before the grant.
    expect(store.evalProposals.list()).toEqual([]);
    expect(store.tasks.list().map((t) => t.id)).toEqual(["t_dry00001"]);
    expect(sums()).toEqual({ tasks: { c: 0 }, runs: { c: 0 } });

    decideApproval(
      { store, tasks: taskPorts(store) },
      pending[0]?.id as string,
      true,
    );
    await runner.runOnce(); // the lead calls propose_change again

    const proposals = store.evalProposals.list();
    expect(proposals).toHaveLength(2);
    expect(proposals.map((p) => p.status)).toEqual(["approved", "approved"]);
    expect(proposals.map((p) => p.beforeRun)).toEqual(["e_1", "e_1"]);
    const added = store.tasks.list().filter((t) => t.id !== "t_dry00001");
    // The case changes' landing task is the human's; the rest are the lead's.
    expect(added.filter((t) => t.requestedBy === "human")).toMatchObject([
      { agent: "ops" },
    ]);
    const made = added.filter((t) => t.requestedBy !== "human");
    expect(made.map((t) => t.agent).sort()).toEqual(["lead", "ops"]);
    expect(made.every((t) => t.requestedBy === "eval-lead")).toBe(true);
    expect(new Set(proposals.map((p) => p.taskId))).toEqual(
      new Set(made.map((t) => t.id)),
    );
    expect(store.approvals.pending()).toEqual([]);
    expect(sums()).toEqual({ tasks: { c: 0 }, runs: { c: 0 } });
  });
});
