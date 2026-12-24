// A dry run of the eval-investigate workflow (ADR 0171, E7 piece 7): the repo's
// real definitions and rules, a temp database and agents on scripted models, so
// nothing is spent. A builder files a bug report, the server starts the
// investigation, and the eval-lead reads the report and a trace and closes it as
// one-off; the report is closed and the verdict reaches the builder's thread.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../../src/adapters/definitions/definitions.ts";
import { workflowSteps } from "../../../src/adapters/definitions/workflows.ts";
import { FakeModel } from "../../../src/adapters/fake/fake-model.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { Dispatcher } from "../../../src/core/app/dispatcher.ts";
import { NativeRunner } from "../../../src/core/app/loop.ts";
import type { TaskServiceDeps } from "../../../src/core/app/task-service.ts";
import { setReportDeps } from "../../../src/features/evals/adapters/reports.ts";
import { systemClock } from "../../clock.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";

const { toolCall, text } = FakeModel;
const ROOT = join(import.meta.dirname, "..", "..", "..");
const AGENTS = join(ROOT, "agents");

let dir: string;
let store: SqliteStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eval-investigate-dry-"));
  store = new SqliteStore(join(dir, "agents.db"));
  setReportDeps({
    store,
    definitions: fsDefinitions(AGENTS),
    ids: { taskId: () => "t_inv1" },
    events: { emit: () => {} },
  } as unknown as TaskServiceDeps);
});
afterEach(() => {
  setReportDeps(null);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the eval-investigate workflow files", () => {
  it("loads with six ordered steps and act as the only human gate", () => {
    const steps = workflowSteps(
      join(ROOT, "workflows", "eval-investigate"),
      AGENTS,
    );
    expect(steps.map((s) => s.id)).toEqual([
      "intake",
      "classify",
      "measure",
      "verdict",
      "act",
      "close",
    ]);
    expect(steps.filter((s) => s.gate === "human").map((s) => s.id)).toEqual([
      "act",
    ]);
  });
});

/** One tool call per model request, in order; text once the script is spent. */
function setup(agentId: string, script: ReturnType<typeof toolCall>[]) {
  const fake = new FakeModel((_req, call) => [script[call] ?? text("done")]);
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
    dir: join(AGENTS, agentId),
    memoryRoot: join(dir, "memory"),
  });
  const runner = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => (id === agentId ? agent : undefined),
    // The real agents run on claude-sdk; the dry run answers for it.
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const tell = (thread: string, to: string) =>
  store.enqueue({
    thread,
    from: "human",
    to,
    kind: "tell",
    body: "Go on.",
    hops: 0,
  });

const decisions = (action: string) =>
  store
    .log()
    .flatMap((r) =>
      r.type === "audit" && r.entry.action === action ? [r.entry.decision] : [],
    );

describe("a dry eval-investigate turn of eval-lead", () => {
  it("reads the report and a trace, closes it as one-off, and tells the builder", async () => {
    store.tasks.create({
      id: "t_b1",
      agent: "builder",
      requestedBy: "human",
      input: "Add slugify",
    });
    store.tasks.setState("t_b1", "working");
    // The builder's task stays open while a subtask runs, so it can hear.
    store.tasks.create({
      id: "t_sub",
      agent: "ops",
      requestedBy: "builder",
      input: "Check the server",
      parentTaskId: "t_b1",
    });
    store.tasks.setState("t_sub", "working");

    const first = setup("builder", [
      toolCall("report_behaviour", {
        target: "builder",
        task_ids: ["t_b1"],
        kind: "bug",
        what: "It committed without running the tests",
        expected: "Tests run before the commit",
      }),
    ]);
    tell("task:t_b1", "builder");
    await first.runner.runOnce();

    const report = store.evals.reports({})[0];
    expect(report?.status).toBe("investigating");
    const invId = report?.investigationTask as string;
    const investigation = store.tasks.get(invId);
    expect(investigation).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
    });
    expect(investigation?.input).toContain("Workflow: eval-investigate");

    const second = setup("eval-lead", [
      toolCall("list_reports", { status: "investigating" }),
      toolCall("get_task_trace", { task_id: "t_b1", offset: 0 }),
      toolCall("close_report", {
        report_id: report?.id,
        verdict: "one-off",
        summary: "The tests ran on the next commit; no pattern in the trace",
      }),
    ]);
    tell(`task:${invId}`, "eval-lead");
    await second.runner.runOnce();

    expect(decisions("eval_read")).toEqual(["allow", "allow"]);
    expect(decisions("close_report")).toEqual(["allow"]);
    expect(store.evals.getReport(report?.id as string)).toMatchObject({
      status: "closed",
      verdict: "one-off",
    });
    const heard = store
      .threadMessages("task:t_b1")
      .filter((m) => m.from.startsWith("evals:"));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ to: "builder", kind: "reply" });
    expect(heard[0]?.body).toContain("one-off");
  });
});
