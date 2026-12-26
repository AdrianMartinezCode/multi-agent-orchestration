// Cancelling a task stops the tasks below it (ADR 0090).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { CancelRegistry, cancelThread } from "../src/core/app/cancel.ts";
import { listTasks } from "../src/core/app/queries/task-views.ts";
import {
  applyTaskOps,
  settleAfterFailure,
  taskRelation,
} from "../src/core/app/tasks.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import type { Caller } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { Harness, text, toolCall } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** A task with one queued message in its thread, as if it were running. */
function task(id: string, agent: string, by: Caller, parent?: string) {
  const t = h.store.tasks.create({
    id,
    agent,
    requestedBy: by,
    input: "work",
    ...(parent && { parentTaskId: parent, replyThread: `task:${parent}` }),
  });
  h.store.tasks.setState(id, "working");
  const m = h.store.enqueue({
    thread: t.thread,
    from: by,
    to: agent,
    kind: "task",
    body: "work",
    hops: 0,
  });
  return { task: t, message: m };
}

/** external:desk → planner (t_root) → evaluator (t_a) → helper (t_aa); generator (t_b) done. */
function tree() {
  task("t_root", "planner", "external:desk");
  task("t_a", "evaluator", "planner", "t_root");
  task("t_aa", "helper", "evaluator", "t_a");
  task("t_b", "generator", "planner", "t_root");
  h.store.tasks.setState("t_b", "completed", { result: "ok" });
}

const state = (id: string) => h.store.tasks.get(id)?.state;
const queuedIn = (id: string) =>
  h.store.threadMessages(`task:${id}`).filter((m) => m.status === "queued");

describe("cancelling a task tree (ADR 0090)", () => {
  it("relates tasks to callers: own, below, other", () => {
    tree();
    expect(taskRelation(h.store, "t_root", "external:desk")).toBe("own");
    expect(taskRelation(h.store, "t_aa", "external:desk")).toBe("below");
    expect(taskRelation(h.store, "t_aa", "planner")).toBe("below");
    expect(taskRelation(h.store, "t_root", "planner")).toBe("other");
    expect(taskRelation(h.store, "t_nope", "planner")).toBeNull();
  });

  it("a caller's cancel stops every open task below, without notices into them", () => {
    tree();
    const { cancelled } = h.store.transaction(() =>
      applyTaskOps(h.store, [
        { op: "cancel", taskId: "t_root", by: "external:desk" },
      ]),
    );
    expect(cancelled.map((c) => c.thread).sort()).toEqual([
      "task:t_a",
      "task:t_aa",
      "task:t_root",
    ]);
    expect([state("t_root"), state("t_a"), state("t_aa")]).toEqual([
      "canceled",
      "canceled",
      "canceled",
    ]);
    expect(h.store.tasks.get("t_aa")?.error).toBe("canceled with task t_root");
    expect(state("t_b")).toBe("completed");
    for (const id of ["t_root", "t_a", "t_aa"])
      expect(queuedIn(id)).toEqual([]);
  });

  it("the human cancelling a thread stops the tasks below and aborts their turns", () => {
    tree();
    const cancels = new CancelRegistry(systemClock);
    const [running] = h.store.threadMessages("task:t_aa");
    const signal = cancels.start(running?.id as string);
    const events = new EventBus();
    const seen: LiveEvent[] = [];
    events.subscribe((e) => seen.push(e));
    cancelThread({ store: h.store, cancels, events }, "task:t_a");
    expect(state("t_a")).toBe("canceled");
    expect(state("t_aa")).toBe("canceled");
    expect(state("t_root")).toBe("working");
    expect(signal.aborted).toBe(true);
    const threads = seen.flatMap((e) =>
      e.type === "thread_cancelled" ? [e.thread] : [],
    );
    expect(threads).toEqual(["task:t_a", "task:t_aa"]);
    // The planner hears that its evaluator task was canceled.
    expect(
      h.store.threadMessages("task:t_root").some((m) => m.to === "planner"),
    ).toBe(true);
  });

  it("cancelling only a subtask tells the task above, which goes on", () => {
    tree();
    const [first] = queuedIn("t_root");
    h.store.fail(first?.id as string, "its turn is over");
    const { queued } = h.store.transaction(() =>
      applyTaskOps(h.store, [
        { op: "cancel", taskId: "t_a", by: "external:desk" },
      ]),
    );
    expect([state("t_a"), state("t_aa")]).toEqual(["canceled", "canceled"]);
    expect(state("t_root")).toBe("working");
    expect(queuedIn("t_root").map((m) => [m.to, m.body])).toEqual([
      ["planner", "Task t_a (evaluator) was canceled."],
    ]);
    expect(queued.map((m) => m.thread)).toEqual(["task:t_root"]);
  });

  it("does not tell a requester about its own cancel", () => {
    tree();
    const { queued } = h.store.transaction(() =>
      applyTaskOps(h.store, [
        { op: "cancel", taskId: "t_a", by: "planner", thread: "task:t_root" },
      ]),
    );
    expect(state("t_a")).toBe("canceled");
    expect(queued).toEqual([]);
  });

  it("tells the thread above when its requester cancels from another thread", () => {
    tree();
    const [first] = queuedIn("t_root");
    h.store.fail(first?.id as string, "its turn is over");
    const { queued } = h.store.transaction(() =>
      applyTaskOps(h.store, [
        { op: "cancel", taskId: "t_a", by: "planner", thread: "chat" },
      ]),
    );
    expect(state("t_a")).toBe("canceled");
    expect(queued.map((m) => [m.thread, m.to, m.body])).toEqual([
      ["task:t_root", "planner", "Task t_a (evaluator) was canceled."],
    ]);
  });

  it("the cancel_task tool in another thread tells the thread that waits", async () => {
    const { runner } = h.setup({
      planner: [
        [toolCall("cancel_task", { task_id: "t_mine" })],
        [text("Canceled it.")],
        [text("Noted.")],
      ],
    });
    h.store.tasks.create({
      id: "t_mine",
      agent: "writer",
      requestedBy: "planner",
      input: "work",
      replyThread: "t1",
    });
    h.store.tasks.setState("t_mine", "working");
    h.fromHuman("planner", "drop that task", "chat");
    await runner.runUntilIdle();

    expect(state("t_mine")).toBe("canceled");
    expect(
      h.store
        .threadMessages("t1")
        .filter((m) => m.to === "planner")
        .map((m) => m.body),
    ).toEqual(["Task t_mine (writer) was canceled."]);
  });

  it("a task that fails stops the tasks below it", () => {
    tree();
    const [m] = h.store.threadMessages("task:t_a");
    h.store.fail(m?.id as string, "boom");
    settleAfterFailure(h.store, m as never, "failed", "boom");
    expect(state("t_a")).toBe("failed");
    expect(state("t_aa")).toBe("canceled");
  });

  it("the registry aborts turns of every thread_cancelled event", () => {
    const cancels = new CancelRegistry(systemClock);
    const events = new EventBus();
    cancels.follow(events);
    const signal = cancels.start("m1");
    events.emit({ type: "thread_cancelled", thread: "t", messageIds: ["m1"] });
    expect(signal.aborted).toBe(true);
  });

  it("lists a caller's tasks and those below, or every task", () => {
    tree();
    const ids = (c: Caller, all = false, open = true) =>
      listTasks(h.store, c, { all, open })
        .map((t) => t.task_id)
        .sort();
    expect(ids("external:desk")).toEqual(["t_a", "t_aa", "t_root"]);
    expect(ids("external:desk", false, false)).toEqual([
      "t_a",
      "t_aa",
      "t_b",
      "t_root",
    ]);
    expect(ids("evaluator")).toEqual(["t_aa"]);
    expect(ids("evaluator", true)).toEqual(["t_a", "t_aa", "t_root"]);
  });
});
