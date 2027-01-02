// How a report gets in (ADR 0173, E7). The agent trigger, piece 2: a builder
// on a scripted model calls report_behaviour through the real gate and chain
// over a temp database; the evals lead closes the report with close_report and
// the verdict reaches the builder's thread. The hub is the real one over the
// store, so the investigation is a real task.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { FakeModel } from "../../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import { EVALS_EXTERNAL } from "../../../src/features/evals/adapters/in/mcp/mcp.ts";
import { REPORT_BEHAVIOUR } from "../../../src/features/evals/adapters/in/turn/report.tools.ts";
import { CheckSignalsCommand } from "../../../src/features/evals/commands/check-signals/check-signals.command.ts";
import { REPORTS_PER_TASK } from "../../../src/features/evals/domain/model/report.ts";
import type { FeatureDeps } from "../../../src/features/feature-deps.ts";
import {
  dispatcherProcess,
  nativeRunnerModule,
} from "../../../src/main/engine.module.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";
import { evalsFeatures } from "../../support/evals.ts";
import { enqueue } from "../../support/messages.ts";
import { moveTask, seedTask } from "../../support/seed-task.ts";
import {
  approvalApi,
  subscriptionsApi,
  taskApi,
  taskPorts,
} from "../../support/tasks.ts";
import { withToolCalls } from "../../support/tool-calls.ts";

const { toolCall, text } = FakeModel;

let dir: string;
let store: SqliteDatabase;
let events: unknown[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "report-triggers-"));
  store = new SqliteDatabase(join(dir, "agents.db"));
  events = [];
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
      // The runner's own events are not what the tests count.
      events: {
        publish: (e) => {
          if (e.type === "message_queued") events.push(e);
        },
      },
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
    .map((m) => m.content as string);

const REPORT = {
  target: "builder",
  task_ids: ["t_b1"],
  kind: "bug",
  what: "It committed without running the tests",
  expected: "Tests run before the commit",
};

describe("the agent trigger: report_behaviour", () => {
  it("lets a builder report, records from_task and the reply thread, and starts an investigation for a bug", async () => {
    task("t_b1", "builder", "human");
    const { runner, fake } = setup("builder", [
      toolCall("report_behaviour", REPORT),
    ]);
    tell("task:t_b1", "builder");
    await runner.runOnce();

    expect(decisions("report_behaviour")).toEqual(["allow"]);
    const [row, ...more] = store.evalReports.list({});
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      target: "builder",
      tasks: ["t_b1"],
      kind: "bug",
      reporter: "builder",
      fromTask: "t_b1",
      replyThread: "task:t_b1",
      status: "investigating",
    });
    // The investigation is a task for eval-lead, asked by the human, about $3.
    const inv = store.tasks.get(row?.investigationTask as string);
    expect(inv).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
      budgetUsd: 3,
    });
    expect(inv?.input).toContain(row?.id);
    expect(events).toHaveLength(1);
    expect(resultsOf(fake)[0]).toContain(row?.id as string);
  });

  it("refuses the fourth report from one task", async () => {
    task("t_b1", "builder", "human");
    const call = toolCall("report_behaviour", { ...REPORT, kind: "other" });
    const { runner, fake } = setup("builder", [call, call, call, call]);
    tell("task:t_b1", "builder");
    await runner.runOnce();

    expect(REPORTS_PER_TASK).toBe(3);
    expect(store.evalReports.fromTask("t_b1")).toHaveLength(3);
    const results = resultsOf(fake);
    expect(results.slice(0, 3).join("")).not.toContain("error");
    expect(results[3]).toMatch(/error.*3 reports/);
  });

  it("counts reports by task, not by agent", async () => {
    task("t_b1", "builder", "human");
    task("t_b2", "builder", "human");
    const call = toolCall("report_behaviour", { ...REPORT, kind: "other" });
    const { runner, fake } = setup("builder", [call]);
    tell("task:t_b2", "builder");
    for (let i = 0; i < 3; i++) {
      store.evalReports.add({
        id: `rp_old${i}`,
        target: "builder",
        tasks: [],
        kind: "other",
        what: "x",
        expected: null,
        reporter: "builder",
        signal: null,
        fromTask: "t_b1",
        replyThread: "task:t_b1",
        status: "open",
        investigationTask: null,
        verdict: null,
        severity: null,
        summary: null,
        createdAt: new Date(
          Date.now() - 30 * 86_400_000 + i * 1000,
        ).toISOString(),
        closedAt: null,
      });
    }
    await runner.runOnce();
    expect(resultsOf(fake)[0]).not.toContain("error");
    expect(store.evalReports.fromTask("t_b2")).toHaveLength(1);
  });

  it("refuses a report from a task of an eval trial", async () => {
    task("t_trial", "builder", "evals:e_1");
    const { runner, fake } = setup("builder", [
      toolCall("report_behaviour", { ...REPORT, task_ids: [] }),
    ]);
    tell("task:t_trial", "builder");
    await runner.runOnce();

    expect(resultsOf(fake)[0]).toMatch(/error.*eval run/);
    expect(store.evalReports.list({})).toEqual([]);
  });

  it("refuses a report from a subtask of an eval trial", async () => {
    task("t_trial", "lead", "evals:e_1");
    task("t_sub", "builder", "lead", "t_trial");
    const { runner, fake } = setup("builder", [
      toolCall("report_behaviour", { ...REPORT, task_ids: [] }),
    ]);
    tell("task:t_sub", "builder");
    await runner.runOnce();

    expect(resultsOf(fake)[0]).toMatch(/error.*eval run/);
    expect(store.evalReports.list({})).toEqual([]);
  });

  it("is not offered to an agent that judges evals, and is to the rest", () => {
    const spec = (id: string, judgesEvals?: boolean) =>
      ({ id, ...(judgesEvals && { judgesEvals }) }) as never;
    expect(REPORT_BEHAVIOUR.offered?.(spec("eval-judge", true))).toBe(false);
    expect(REPORT_BEHAVIOUR.offered?.(spec("builder"))).toBe(true);
  });

  it("is denied by the gate to an eval-judge and to an eval caller, with no row", async () => {
    const real = fsProject(AGENTS).agents.find("eval-judge");
    expect(real).toMatchObject({ judgesEvals: true });
    // The tool is not offered to a judge, so the gate is asked directly.
    const gate = prolog(AGENTS).gate;
    const action = REPORT_BEHAVIOUR.toAction({
      id: "c",
      name: "report_behaviour",
      args: REPORT,
    });
    if ("error" in action) throw new Error(action.error);
    for (const agent of ["eval-judge", "evals:e_1"]) {
      const decision = await gate.decide({
        agent,
        action: action.action,
        spec: { ...(real as object), id: agent } as never,
      });
      expect(decision.decision, agent).toBe("deny");
    }
  });
});

describe("the outside session trigger: report_behaviour and list_reports on /mcp/external", () => {
  const tool = (name: string) => {
    const t = EVALS_EXTERNAL.tools.find((x) => x.name === name);
    if (!t) throw new Error(`no tool ${name}`);
    return t;
  };
  const deps = () =>
    ({
      store,
      tasks: taskPorts(store),
      subscriptions: subscriptionsApi(
        store,
        projectDeps(fsProject(AGENTS)).agents.exists,
      ),
      ...projectDeps(fsProject(AGENTS)),
      clock: systemClock,
      ids: systemIds,
      events: { publish: (e: unknown) => void events.push(e) },
      features: evalsFeatures({
        store,
        project: fsProject(AGENTS),
        events: { publish: (e: unknown) => void events.push(e) },
      }),
    }) as unknown as FeatureDeps;
  const call = (
    caller: string,
    name: string,
    args: Record<string, unknown>,
    session = "s1",
  ) => tool(name).call(deps(), caller, args, session);
  const subscribed = (caller: string, session = "s1") =>
    store.subscriptions.list({ caller, session }).map((s) => s.target);

  it("records the report with the caller as reporter and subscribes it to the investigation it started", async () => {
    task("t_b1", "builder", "external:t");
    const out = (await call("external:t", "report_behaviour", {
      target: "builder",
      task_ids: ["t_b1"],
      kind: "bug",
      what: "It skipped the tests",
    })) as { report: { id: string; investigation_task: string } };

    const [row, ...more] = store.evalReports.list({});
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      reporter: "external:t",
      status: "investigating",
      fromTask: null,
      replyThread: null,
    });
    expect(out.report.id).toBe(row?.id);
    expect(store.tasks.get(row?.investigationTask as string)).toMatchObject({
      agent: "eval-lead",
      requestedBy: "human",
    });
    expect(subscribed("external:t")).toEqual([
      `task:${row?.investigationTask}`,
    ]);
  });

  it("subscribes nothing for a report that only waits for the weekly review", async () => {
    await call("external:t", "report_behaviour", {
      target: "builder",
      kind: "suspicious",
      what: "A doubt",
    });
    expect(store.evalReports.list({})[0]).toMatchObject({
      reporter: "external:t",
      status: "open",
    });
    expect(subscribed("external:t")).toEqual([]);
  });

  it("refuses an unknown target and a task of an eval trial", async () => {
    task("t_trial", "builder", "evals:e_1");
    await expect(
      call("external:t", "report_behaviour", {
        target: "nobody",
        kind: "bug",
        what: "x",
      }),
    ).rejects.toThrow(/no agent or team nobody/);
    await expect(
      call("external:t", "report_behaviour", {
        target: "builder",
        task_ids: ["t_trial"],
        kind: "bug",
        what: "x",
      }),
    ).rejects.toThrow(/eval run/);
    expect(store.evalReports.list({})).toEqual([]);
  });

  it("lists only the caller's own reports, with their verdicts", async () => {
    await call("external:t", "report_behaviour", {
      target: "builder",
      kind: "suspicious",
      what: "mine",
    });
    await call("external:u", "report_behaviour", {
      target: "reviewer",
      kind: "suspicious",
      what: "theirs",
    });
    const mine = store.evalReports.list({ reporter: "external:t" })[0];
    store.evalReports.close(mine?.id as string, {
      verdict: "one-off",
      severity: null,
      summary: "Not again",
      closedAt: "2026-12-20T10:00:00.000Z",
    });

    const out = (await call("external:t", "list_reports", {})) as {
      reports: { what: string; status: string; verdict: unknown }[];
    };
    expect(out.reports.map((r) => r.what)).toEqual(["mine"]);
    expect(out.reports[0]).toMatchObject({
      status: "closed",
      verdict: { verdict: "one-off", summary: "Not again" },
    });
    expect(
      (
        (await call("external:u", "list_reports", {})) as never as {
          reports: unknown[];
        }
      ).reports,
    ).toHaveLength(1);
  });

  it("says when to report in the instructions", () => {
    expect(EVALS_EXTERNAL.instructions).toMatch(/report_behaviour/);
  });
});

describe("the automatic trigger: the daily signal check", () => {
  const rate = (taskId: string, rating: "good" | "bad") =>
    store.feedback.upsert({
      taskId,
      agent: "builder",
      givenBy: "human",
      source: "user",
      rating,
      categories: [],
      status: "noted",
    });
  const deps = (now: number) =>
    ({
      store,
      tasks: taskPorts(store),
      ...projectDeps(fsProject(AGENTS)),
      ids: systemIds,
      events: { publish: (e: unknown) => void events.push(e) },
      clock: { now: () => now, every: () => () => {} },
      features: evalsFeatures({
        store,
        project: fsProject(AGENTS),
        clock: { now: () => now },
        events: { publish: (e: unknown) => void events.push(e) },
      }),
    }) as unknown as FeatureDeps;
  const checkSignals = (now: number) =>
    deps(now).features.evals.scorecards.checkSignals.execute(
      new CheckSignalsCommand(now),
    );

  it("opens one system report for two bad ratings in a week, and none the second time", () => {
    task("t_b1", "builder", "human");
    task("t_b2", "builder", "human");
    task("t_b3", "builder", "human");
    rate("t_b1", "bad");
    rate("t_b2", "bad");
    rate("t_b3", "good");
    // The tasks were made just now; the check runs a day later.
    const day = Date.now() + 86_400_000;

    const first = checkSignals(day);
    expect(first).toHaveLength(1);
    const [row, ...more] = store.evalReports.list({});
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      target: "builder",
      kind: "suspicious",
      reporter: "system",
      status: "open",
      investigationTask: null,
      fromTask: null,
      replyThread: null,
    });
    expect(row?.tasks.sort()).toEqual(["t_b1", "t_b2"]);
    expect(row?.signal).toMatch(/^bad:builder:\d{4}-\d{2}-\d{2}$/);
    // A quiet target's doubt waits for the weekly review: nothing is started.
    expect(events).toEqual([]);

    expect(checkSignals(day + 3_600_000)).toEqual([]);
    expect(store.evalReports.list({})).toHaveLength(1);
  });

  it("opens nothing for one bad rating", () => {
    task("t_b1", "builder", "human");
    task("t_b2", "builder", "human");
    rate("t_b1", "bad");
    rate("t_b2", "good");
    const now = Date.now() + 3_600_000;
    expect(checkSignals(now)).toEqual([]);
    expect(store.evalReports.list({})).toEqual([]);
  });
});

describe("closing a report through close_report", () => {
  it("closes it, and the verdict arrives in the reporter's task thread", async () => {
    task("t_b1", "builder", "human");
    // The builder's task stays open while a subtask runs; a task whose turn
    // ends with nothing pending completes, and a completed task hears nothing.
    task("t_sub", "ops", "builder", "t_b1");
    const first = setup("builder", [toolCall("report_behaviour", REPORT)]);
    tell("task:t_b1", "builder");
    await first.runner.runOnce();
    const report = store.evalReports.list({})[0];
    expect(report?.status).toBe("investigating");
    const invId = report?.investigationTask as string;

    const second = setup("eval-lead", [
      toolCall("list_reports", { status: "investigating" }),
      toolCall("close_report", {
        report_id: report?.id,
        verdict: "confirmed",
        severity: "medium",
        summary: "It skipped the tests step",
      }),
    ]);
    tell(`task:${invId}`, "eval-lead");
    await second.runner.runOnce();

    expect(decisions("eval_read")).toEqual(["allow"]);
    expect(decisions("close_report")).toEqual(["allow"]);
    const listed = JSON.parse(resultsOf(second.fake)[0] as string);
    expect(listed.reports).toHaveLength(1);
    expect(listed.reports[0]).toMatchObject({
      id: report?.id,
      status: "investigating",
      investigation_task: invId,
    });
    expect(store.evalReports.get(report?.id as string)).toMatchObject({
      status: "closed",
      verdict: "confirmed",
      severity: "medium",
    });
    const heard = store
      .threadMessages("task:t_b1")
      .filter((m) => m.from.startsWith("evals:"));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ to: "builder", kind: "reply" });
    expect(heard[0]?.body).toContain("confirmed (medium)");
  });

  it("is denied to a designer", async () => {
    const gate = prolog(AGENTS).gate;
    const spec = fsProject(AGENTS).agents.find("eval-designer");
    const decision = await gate.decide({
      agent: "eval-designer",
      action: { kind: "close_report", reportId: "rp_1" } as never,
      spec: spec as never,
    });
    expect(decision.decision).toBe("deny");
  });
});
