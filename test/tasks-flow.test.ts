import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cancelThread } from "../src/cancel.ts";
import { EventBus } from "../src/events.ts";
import type { FakeScript } from "../src/fake-model.ts";
import { recordTaskToolCalls } from "../src/tasks.ts";
import { toAction } from "../src/tools.ts";
import { Harness, lastToolResult, text, toolCall } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** Lets `writer` take tasks from `callers` by adding the key to its agent.md. */
function writerAccepts(callers: string[]) {
  const file = join(h.root, "agents", "writer", "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "---\n",
      `---\naccepts_tasks_from: [${callers.join(", ")}]\n`,
    ),
  );
}

const createTask = toolCall("create_task", {
  agent: "writer",
  input: "Draft the intro.",
});

/** The only task's id, read when a script runs. */
const taskId = () => {
  const [task] = h.store.tasks.list();
  if (!task) throw new Error("no task yet");
  return task.id;
};

function setup(scripts: { planner: FakeScript; writer: FakeScript }) {
  const events = new EventBus();
  const out = h.setup(scripts, { events });
  writerAccepts(["planner"]);
  recordTaskToolCalls(h.store, events);
  return { ...out, events };
}

const states = (id: string) =>
  h.store.tasks
    .events(id)
    .filter((e) => e.type === "task.state")
    .map((e) => e.data.state);

describe("task tool arguments (ADR 0065)", () => {
  const parse = (name: string, args: Record<string, unknown>) =>
    toAction({ id: "c", name, args });

  it("checks each tool's arguments", () => {
    expect(parse("create_task", { agent: " writer ", input: "x" })).toEqual({
      action: { kind: "create_task", agent: "writer", input: "x" },
    });
    expect(parse("create_task", { agent: "writer" })).toHaveProperty("error");
    expect(
      parse("update_task", { state: "working", message: "x" }),
    ).toHaveProperty("error");
    expect(parse("reply_task", { task_id: "t_1", message: "a" })).toEqual({
      action: { kind: "reply_task", taskId: "t_1", message: "a" },
    });
    expect(parse("cancel_task", {})).toHaveProperty("error");
  });
});

describe("tasks between agents (ADR 0065)", () => {
  it("runs a task in its own thread and brings the result back to the caller", async () => {
    const { runner, fake } = setup({
      planner: [[createTask], [text("Asked writer.")], [text("Got it.")]],
      writer: [[text("Here is the intro.")]],
    });
    h.fromHuman("planner", "plan the post");
    await runner.runUntilIdle();

    const [task] = h.store.tasks.list();
    expect(task).toMatchObject({
      agent: "writer",
      requestedBy: "planner",
      state: "completed",
      result: "Here is the intro.",
      replyThread: "t1",
    });
    const id = task?.id as string;
    expect(states(id)).toEqual(["submitted", "working", "completed"]);
    expect(h.store.tasks.events(id).map((e) => e.type)).toEqual([
      "task.state",
      "task.state",
      "run.started",
      "run.done",
      "task.state",
    ]);

    const [first] = h.store.threadMessages(`task:${id}`);
    expect(first).toMatchObject({
      from: "planner",
      to: "writer",
      kind: "task",
    });
    expect(first?.body).toContain("Draft the intro.");

    // The result woke the planner in its own thread.
    const notice = h.store
      .threadMessages("t1")
      .find((m) => m.from === "writer");
    expect(notice).toMatchObject({ to: "planner", kind: "reply" });
    expect(notice?.body).toContain(`Task ${id} (writer) completed`);
    expect(notice?.body).toContain("Here is the intro.");
    expect(fake("planner").requests).toHaveLength(3);
  });

  it("denies a task the receiver does not accept from the caller", async () => {
    const { runner, fake } = setup({
      planner: [[createTask], [text("Denied.")]],
      writer: [],
    });
    writerAccepts([]);
    writeFileSync(
      join(h.root, "agents", "writer", "agent.md"),
      "---\nmodel: writer-model\ncan_message: [planner]\n---\nYou are writer.\n",
    );
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toBe(
      "denied by accepts_tasks",
    );
    expect(h.store.tasks.list()).toEqual([]);
  });

  it("round-trips an input-required question through reply_task", async () => {
    const { runner, fake } = setup({
      planner: (_req, call) =>
        [
          () => [createTask],
          () => [text("Asked.")],
          () => [
            toolCall("reply_task", { task_id: taskId(), message: "Casual." }),
          ],
          () => [text("Replied.")],
          () => [text("Thanks.")],
        ][call]?.() ?? [],
      writer: [
        [
          toolCall("update_task", {
            state: "input-required",
            message: "Which tone?",
          }),
        ],
        [text("Waiting.")],
        [text("A casual intro.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();

    const id = taskId();
    expect(states(id)).toEqual([
      "submitted",
      "working",
      "input-required",
      "working",
      "completed",
    ]);
    expect(h.store.tasks.get(id)?.result).toBe("A casual intro.");
    const bodies = h.store.threadMessages("t1").map((m) => m.body);
    expect(bodies.some((b) => b.includes("needs input:\n\nWhich tone?"))).toBe(
      true,
    );
    const writerSaw = fake("writer").requests[2]?.messages.at(-1);
    expect(JSON.stringify(writerSaw)).toContain("Casual.");
  });

  it("cancel_task stops a task waiting for input", async () => {
    const { runner } = setup({
      planner: (_req, call) =>
        [
          () => [createTask],
          () => [text("Asked.")],
          () => [toolCall("cancel_task", { task_id: taskId() })],
          () => [text("Cancelled.")],
        ][call]?.() ?? [],
      writer: [
        [toolCall("update_task", { state: "input-required", message: "?" })],
        [text("Waiting.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    const task = h.store.tasks.get(taskId());
    expect(task?.state).toBe("canceled");
    expect(task?.error).toBe("canceled by planner");
  });

  it("refuses task actions on tasks that are not yours", async () => {
    const { runner, fake } = setup({
      planner: [
        [
          toolCall("update_task", { state: "completed", message: "x" }),
          toolCall("reply_task", { task_id: "t_00000000", message: "x" }),
          toolCall("create_task", { agent: "planner", input: "x" }),
        ],
        [text("Done.")],
      ],
      writer: [],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    const results = (fake("planner").requests[1]?.messages ?? [])
      .filter((m) => m.role === "tool")
      .map((m) => m.content);
    expect(results).toEqual([
      "error: update_task works only on a task you are doing, from its thread",
      "error: no task t_00000000 created by you",
      "error: an agent cannot hand a task to itself",
    ]);
  });

  it("reads its tasks with list_tasks and get_task; others' are denied (ADR 0090)", async () => {
    const { runner, fake } = setup({
      planner: (_req, call) =>
        [
          () => [createTask],
          () => [text("Asked.")],
          () => [
            toolCall("list_tasks", {}),
            toolCall("get_task", { task_id: taskId() }),
            toolCall("list_tasks", { all: true }),
            toolCall("get_task", { task_id: "t_00000000" }),
          ],
          () => [text("Read.")],
        ][call]?.() ?? [],
      writer: [
        [toolCall("update_task", { state: "input-required", message: "?" })],
        [text("Waiting.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    const results = (fake("planner").requests[3]?.messages ?? [])
      .filter((m) => m.role === "tool")
      .map((m) => m.content)
      .slice(-4);
    expect(JSON.parse(results[0] ?? "")).toMatchObject({
      tasks: [{ task_id: taskId(), agent: "writer", state: "input-required" }],
    });
    expect(JSON.parse(results[1] ?? "")).toMatchObject({
      task_id: taskId(),
      subtasks: [],
    });
    expect(results[2]).toMatch(/manages_tasks/);
    expect(results[3]).toBe("error: no task t_00000000");
  });

  it("fails the task and tells the caller when the run gives up", async () => {
    const { runner } = setup({
      planner: [[createTask], [text("Asked.")], [text("Noted.")]],
      writer: () => {
        throw new Error("model down");
      },
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    const task = h.store.tasks.get(taskId());
    expect(task?.state).toBe("failed");
    expect(task?.error).toContain("model down");
    expect(
      h.store.tasks
        .events(taskId())
        .filter((e) => e.type === "run.done")
        .map((e) => e.data.status),
    ).toEqual(["released", "released", "released"]);
    const notice = h.store.threadMessages("t1").at(-1);
    expect(notice?.body).toContain("failed: model down");
  });

  it("the human cancelling the task's thread cancels the task and tells the caller", async () => {
    const { runner } = setup({
      planner: [[createTask], [text("Asked.")], [text("Noted.")]],
      writer: [],
    });
    h.fromHuman("planner", "plan");
    await runner.runOnce();
    cancelThread({ store: h.store }, `task:${taskId()}`);
    await runner.runUntilIdle();
    expect(h.store.tasks.get(taskId())?.state).toBe("canceled");
    expect(h.store.threadMessages("t1").at(-1)?.body).toContain(
      "was canceled.",
    );
  });

  it("records the run's tool calls as task events", async () => {
    const { runner } = setup({
      planner: [[createTask], [text("Asked.")], [text("Ok.")]],
      writer: [
        [toolCall("remember", { note: "intro drafted" })],
        [text("Done.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    const calls = h.store.tasks
      .events(taskId())
      .filter((e) => e.type === "tool.called");
    expect(calls).toMatchObject([
      {
        data: {
          agent: "writer",
          name: "remember",
          decision: "allow",
          rule: "remember_own/1",
        },
      },
    ]);
  });
});
