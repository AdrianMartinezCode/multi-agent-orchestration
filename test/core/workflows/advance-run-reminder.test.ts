import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DecideNodeCommand } from "../../../src/features/workflows/commands/decide-node/decide-node.command.ts";
import { FinishNodeCommand } from "../../../src/features/workflows/commands/finish-node/finish-node.command.ts";
import { THREAD_TURNS } from "../../../src/features/workflows/domain/model/engine-limits.ts";
import { RULES } from "../../definitions.ts";
import { runWorld } from "./support/engine-fakes.ts";
import {
  advance,
  attempts,
  done,
  edge,
  endStep,
  run,
  started,
  startIn,
  step,
  taskOf,
  toOwner,
  type World,
} from "./support/engine-run.ts";

const graph = (extra: Record<string, unknown> = {}) => ({
  nodes: [step("a", { retry: 0, ...extra }), endStep("done")],
  edges: [edge("a", "done")],
});
const mine = graph({ agent: "$owner" });

const reminders = (w: World) =>
  toOwner(w).filter((m) => m.body.includes("This is the only reminder"));

const ticks = async (w: World, count = 3) => {
  for (let i = 0; i < count; i++) await w.advanceOpen.execute();
};

const busy = (w: World) =>
  w.ownerThreads.states.set("th1", { quiet: false, openSubtasks: false });

async function going(g: Record<string, unknown> = mine) {
  const w = await started(g);
  await advance(w);
  return w;
}

const STOPPED = { status: "ended", result: "stopped" };

describe("advance-run: a quiet owner", () => {
  it("is reminded once, then the run is stopped", async () => {
    const w = await going();
    await advance(w);
    expect(reminders(w)).toHaveLength(1);
    expect(run(w).status).not.toBe("ended");
    const before = toOwner(w).length;
    await advance(w);
    await advance(w);
    expect(reminders(w)).toHaveLength(1);
    expect(run(w)).toMatchObject(STOPPED);
    expect(toOwner(w)).toHaveLength(before + 1);
  });

  it("cancels the tasks that ask when it stops the run", async () => {
    const w = await going(graph());
    w.nodeTasks.set("task-1", { state: "input-required", question: "Which?" });
    await ticks(w, 5);
    expect(run(w)).toMatchObject(STOPPED);
    expect(w.nodeTasks.canceled.map((c) => c.taskId)).toContain("task-1");
  });

  it.each([
    ["is busy", { quiet: false, openSubtasks: false }, {}],
    ["has open subtasks", { quiet: true, openSubtasks: true }, {}],
    [
      "waits on a human",
      { quiet: true, openSubtasks: false, waitsOnHuman: true },
      {},
    ],
    ["asks for input", undefined, { state: "input-required" as const }],
  ])("is left alone while it %s", async (_, thread, task) => {
    const w = await started(mine);
    if (thread) w.ownerThreads.states.set("th1", thread);
    w.ownerTasks.put(task);
    await ticks(w, 5);
    expect(reminders(w)).toEqual([]);
    expect(run(w).status).not.toBe("ended");
  });

  it("is left alone while its task is held elsewhere", async () => {
    const w = await started(mine);
    w.nodeTasks.states.set("t1", {
      state: "working",
      agent: "builder",
      thread: "th1",
      costUsd: 0,
      tainted: false,
      heldElsewhere: true,
    });
    await ticks(w, 5);
    expect(reminders(w)).toEqual([]);
    expect(run(w).status).not.toBe("ended");
  });

  it("is not reminded while an agent step works", async () => {
    const w = await going({
      nodes: [
        step("s", { agent: "$owner" }),
        step("a", { agent: "$owner" }),
        step("b"),
        endStep("done"),
      ],
      start: "s",
      edges: [
        edge("s", "a"),
        edge("s", "b"),
        edge("a", "done"),
        edge("b", "done"),
      ],
    });
    const finish = () =>
      w.finishNode.execute(
        new FinishNodeCommand({ agent: "builder", task: "t1" }, "done"),
      );
    await finish();
    await advance(w);
    await finish();
    await ticks(w, 5);
    expect(reminders(w)).toEqual([]);
    expect(run(w).status).not.toBe("ended");
  });

  it("is reminded again after a decision", async () => {
    const w = await going(graph());
    w.nodeTasks.set("task-1", { state: "failed", error: "boom" });
    await ticks(w, 2);
    expect(reminders(w)).toHaveLength(1);
    await w.decide.execute(
      new DecideNodeCommand("human", run(w).id, "a", { kind: "again" }),
    );
    await ticks(w, 1);
    w.nodeTasks.set("task-2", { state: "failed", error: "boom" });
    await ticks(w, 2);
    expect(reminders(w)).toHaveLength(2);
    expect(run(w).status).not.toBe("ended");
  });

  it("is reminded by each run, and none stops while one works", async () => {
    const w = await started(mine);
    await startIn(w, graph());
    await ticks(w, 6);
    const runs = w.runs.list({ limit: 10 });
    expect(reminders(w)).toHaveLength(1);
    for (const r of runs) expect(w.runs.get(r.id)?.status).not.toBe("ended");
    w.nodeTasks.set("task-1", { state: "failed", error: "boom" });
    await ticks(w, 5);
    expect(reminders(w)).toHaveLength(2);
    for (const r of runs) expect(w.runs.get(r.id)).toMatchObject(STOPPED);
  });

  it.each([
    [27, "ended", 1],
    [26, "running", 0],
  ])("with %i turns the run is %s", async (turns, status, messages) => {
    const w = await going(graph());
    busy(w);
    const before = toOwner(w).length;
    w.ownerTasks.put({ turns });
    await advance(w);
    expect(run(w).status === "ended").toBe(status === "ended");
    expect(toOwner(w)).toHaveLength(before + messages);
    if (messages) expect(run(w)).toMatchObject(STOPPED);
  });

  it.each([
    ["an owner step", mine, undefined],
    ["a failed task", graph(), { state: "failed" as const, error: "boom" }],
    [
      "a question",
      graph(),
      { state: "input-required" as const, question: "Which?" },
    ],
    ["a missing finish_node", graph(), { state: "completed" as const }],
  ])("closes a run stuck on %s within a few ticks", async (_, g, task) => {
    const w = await going(g);
    if (task) w.nodeTasks.set("task-1", task);
    await ticks(w, 8);
    expect(run(w).status).toBe("ended");
    expect(attempts(w).every((a) => a.state === "ended")).toBe(true);
  });

  /** What the gate says while the open tasks are at their limit. */
  const full = { decision: "wait", reason: "too many open tasks" } as const;
  const asks = { state: "input-required", question: "Which?" } as const;

  it("closes a run whose question keeps another step waiting", async () => {
    const w = runWorld();
    w.nodeTasks.answers.set("reviewer", full);
    await startIn(w, {
      nodes: [
        step("s"),
        step("a"),
        step("b", { agent: "reviewer" }),
        endStep("done"),
      ],
      start: "s",
      edges: [
        edge("s", "a"),
        edge("s", "b"),
        edge("a", "done"),
        edge("b", "done"),
      ],
    });
    await advance(w);
    done(w, "s");
    await advance(w);
    w.nodeTasks.set(taskOf(w, "a"), asks);
    await ticks(w, 8);
    expect(reminders(w)).toHaveLength(1);
    expect(run(w)).toMatchObject(STOPPED);
  });

  it("closes a run whose question keeps another run waiting", async () => {
    const w = runWorld();
    w.nodeTasks.answers.set("reviewer", full);
    const asking = await startIn(w, graph());
    await startIn(w, graph({ agent: "reviewer" }));
    await ticks(w, 1);
    w.nodeTasks.set("task-1", asks);
    await ticks(w, 8);
    expect(w.runs.get(asking)).toMatchObject(STOPPED);
  });

  it("keeps as many turns as the rules allow", () => {
    const rules = readFileSync(`${RULES}/core/limits.pl`, "utf8");
    expect(rules).toContain(`max_thread_turns(${THREAD_TURNS}).`);
  });

  it("closes a run stuck on a refused task within a few ticks", async () => {
    const w = await started(graph());
    w.nodeTasks.answers.set("builder", { decision: "never", reason: "no" });
    await ticks(w, 8);
    expect(run(w)).toMatchObject(STOPPED);
  });
});
