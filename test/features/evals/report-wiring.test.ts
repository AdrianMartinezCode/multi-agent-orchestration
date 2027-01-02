// The report tools take what they need from the feature's use cases
// (ctx.features.evals): nothing is set from outside. A builder on a scripted
// model calls report_behaviour through the real gate and chain over a temp
// database, and the evals lead closes the report with close_report.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { FakeModel } from "../../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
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
import { approvalApi, taskApi, taskPorts } from "../../support/tasks.ts";
import { withToolCalls } from "../../support/tool-calls.ts";

const { toolCall, text } = FakeModel;

let dir: string;
let store: SqliteDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "report-wiring-"));
  store = new SqliteDatabase(join(dir, "agents.db"));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A task of `agent` asked by `by`, working. */
function task(id: string, agent: string, by: string, parent?: string) {
  seedTask(store.tasks, {
    id,
    agent,
    requestedBy: by,
    input: "Add slugify",
    ...(parent !== undefined && { parentTaskId: parent }),
  });
  moveTask(store.tasks, id, "working");
}

/** One script step per model request, in order; text once it is spent. */
function setup(agentId: string, script: ReturnType<typeof toolCall>[]) {
  const fake = new FakeModel((_req, call) => [script[call] ?? text("done")]);
  const gate = prolog(AGENTS, {
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  }).gate;
  const { native } = nativeRunnerModule(
    withToolCalls({
      clock: systemClock,
      store,
      gate,
      models: { get: () => fake },
      ...hostPorts,
      approvals: approvalApi({ store }),
      tasks: taskApi({
        store,
        gate,
        project: fsProject(AGENTS),
        clock: systemClock,
        ...hostPorts,
      }),
      ...projectDeps(fsProject(AGENTS)),
    }),
  );
  const agent = new Agent({
    dir: join(AGENTS, agentId),
    memoryRoot: join(dir, "memory"),
  });
  const runner = dispatcherProcess({
    clock: systemClock,
    store,
    tasks: taskPorts(store),
    agents: (id) => (id === agentId ? agent : undefined),
    // The real agents run on claude-sdk; the dry run answers for it.
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const tell = (thread: string, to: string, body = "Go on.") =>
  enqueue(store, { thread, from: "human", to, kind: "tell", body, hops: 0 });

/** The tool results the model was given, in call order. */
const resultsOf = (fake: FakeModel) =>
  (fake.requests.at(-1)?.messages ?? [])
    .filter((m) => m.role === "tool")
    .map((m) => m.content as string);

const REPORT = {
  target: "builder",
  task_ids: ["t_b1"],
  kind: "bug",
  what: "It committed without running the tests",
  expected: "Tests run before the commit",
};

/** The builder, working on t_b1, files REPORT. */
async function fileReport() {
  const { runner, fake } = setup("builder", [
    toolCall("report_behaviour", REPORT),
  ]);
  tell("task:t_b1", "builder");
  await runner.runOnce();
  return resultsOf(fake)[0];
}

describe("the report tools with nothing set from outside", () => {
  it("starts an investigation for a builder's bug report", async () => {
    task("t_b1", "builder", "human");

    expect(await fileReport()).toMatch(
      /^recorded report rp_\S+ and started investigation \S+,/,
    );
    const report = store.evalReports.list({})[0];
    expect(report?.status).toBe("investigating");
    expect(store.tasks.get(report?.investigationTask as string)).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
    });
  });

  it("delivers the verdict to the builder's thread when the evals lead closes the report", async () => {
    task("t_b1", "builder", "human");
    // The builder's task stays open while a subtask runs; a task whose turn
    // ends with nothing pending completes, and a completed task hears nothing.
    task("t_sub", "ops", "builder", "t_b1");
    expect(await fileReport()).toMatch(/^recorded report rp_/);
    const report = store.evalReports.list({})[0];
    const invId = report?.investigationTask as string;

    const lead = setup("eval-lead", [
      toolCall("close_report", {
        report_id: report?.id,
        verdict: "confirmed",
        severity: "medium",
        summary: "It skipped the tests step",
      }),
    ]);
    tell(`task:${invId}`, "eval-lead");
    await lead.runner.runOnce();

    expect(store.evalReports.get(report?.id as string)).toMatchObject({
      status: "closed",
      verdict: "confirmed",
    });
    const heard = store
      .threadMessages("task:t_b1")
      .filter((m) => m.from.startsWith("evals:"));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ to: "builder", kind: "reply" });
    expect(heard[0]?.body).toContain("confirmed (medium)");
  });
});
