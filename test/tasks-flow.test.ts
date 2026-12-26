import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { cancelThread } from "../src/core/app/cancel.ts";
import {
  recordTaskToolCalls,
  settleAfterCommit,
  taskRunStarted,
} from "../src/core/app/tasks.ts";
import { toAction } from "../src/core/app/tools.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { Harness, lastToolResult, send, text, toolCall } from "./harness.ts";
import { pendingApproval, pendingQuestion } from "./waits.ts";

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

describe("task cost", () => {
  it("adds what a failed run's model calls cost to its task and the parent", async () => {
    const { runner } = setup({
      planner: [],
      writer: (_req, call) => {
        if (call > 0) throw new Error("model down");
        return [
          toolCall("update_task", { state: "working", message: "on it" }),
          {
            type: "done",
            served: { name: "m", provider: "p", model: "m" },
            costUsd: 0.5,
          },
        ];
      },
    });
    const parent = h.store.tasks.create({
      agent: "planner",
      requestedBy: "human",
      input: "work",
    });
    const child = h.store.tasks.create({
      agent: "writer",
      requestedBy: "planner",
      input: "work",
      parentTaskId: parent.id,
    });
    h.store.tasks.setState(child.id, "working");
    const message = h.store.enqueue({
      thread: child.thread,
      from: "planner",
      to: "writer",
      kind: "task",
      body: "work",
      hops: 0,
    });

    await runner.runOnce();

    expect(h.store.get(message.id)?.lastError).toBe("model down");
    expect({
      child: h.store.tasks.get(child.id)?.costUsd,
      parent: h.store.tasks.get(parent.id)?.costUsd,
    }).toEqual({ child: 0.5, parent: 0.5 });
  });
});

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

  it("a subtask's late result does not end a task still waiting for its caller's answer", () => {
    const tasks = h.store.tasks;
    tasks.create({
      id: "t_parent",
      agent: "writer",
      requestedBy: "planner",
      input: "Plan",
    });
    tasks.setState("t_parent", "working");
    tasks.create({
      id: "t_child",
      agent: "planner",
      requestedBy: "writer",
      input: "Evaluate",
      parentTaskId: "t_parent",
      replyThread: "task:t_parent",
    });
    tasks.setState("t_child", "working");
    tasks.setState("t_child", "completed", { result: "Duplicate report." });
    tasks.setState("t_parent", "input-required", {
      question: "Reply approve.",
    });
    // The child's completion notice wakes the parent's agent in its thread.
    const notice = h.store.enqueue({
      thread: "task:t_parent",
      from: "planner",
      to: "writer",
      kind: "reply",
      body: "Task t_child (planner) completed:\n\nDuplicate report.",
      hops: 0,
    });
    expect(h.store.claimNext("writer")?.id).toBe(notice.id);
    taskRunStarted(h.store, notice);
    h.store.complete(notice.id);
    settleAfterCommit(
      h.store,
      notice,
      "writer",
      "The approval question is still open.",
    );
    expect(tasks.get("t_parent")?.state).toBe("input-required");
    expect(states("t_parent")).toEqual([
      "submitted",
      "working",
      "input-required",
    ]);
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
      "error: no task t_00000000",
      "error: an agent cannot hand a task to itself",
    ]);
  });

  /** An input-required task made by an outside caller, in no tree of the planner. */
  const outsideWaiting = () => {
    h.store.tasks.create({
      id: "t_0000face",
      agent: "writer",
      requestedBy: "external:desk",
      input: "Draft it.",
    });
    h.store.tasks.setState("t_0000face", "working");
    h.store.tasks.setState("t_0000face", "input-required", {
      question: "Tone?",
    });
  };
  const replyOutside = toolCall("reply_task", {
    task_id: "t_0000face",
    message: "Casual.",
  });
  const messagesOn = (id: string) =>
    h.store.tasks.events(id).filter((e) => e.type === "message");

  it("an agent with manages_tasks replies to any task and the event says via (ADR 0090)", async () => {
    const { runner } = setup({
      planner: [[replyOutside], [text("Replied.")]],
      writer: [],
    });
    const file = join(h.root, "agents", "planner", "agent.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("---\n", "---\nmanages_tasks: true\n"),
    );
    outsideWaiting();
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(h.store.tasks.get("t_0000face")?.state).toBe("working");
    expect(messagesOn("t_0000face").map((e) => e.data)).toEqual([
      { from: "planner", body: "Casual.", via: "manages_tasks" },
    ]);
  });

  it("an agent without manages_tasks may not reply to a task outside its trees (ADR 0090)", async () => {
    const { runner, fake } = setup({
      planner: [[replyOutside], [text("Denied.")]],
      writer: [],
    });
    outsideWaiting();
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toMatch(
      /manages_tasks/,
    );
    expect(h.store.tasks.get("t_0000face")?.state).toBe("input-required");
    expect(messagesOn("t_0000face")).toEqual([]);
  });

  it("replying to a working task queues the message and keeps it working (ADR 0146)", async () => {
    const { runner } = setup({
      planner: [[replyOutside], [text("Replied.")]],
      writer: [],
    });
    const file = join(h.root, "agents", "planner", "agent.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("---\n", "---\nmanages_tasks: true\n"),
    );
    outsideWaiting();
    h.store.tasks.setState("t_0000face", "working");
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(h.store.tasks.get("t_0000face")?.state).toBe("working");
    expect(messagesOn("t_0000face").map((e) => e.data)).toEqual([
      { from: "planner", body: "Casual.", via: "manages_tasks" },
    ]);
    const queued = h.store.threadMessages("task:t_0000face");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "reply",
      to: "writer",
      body: "Casual.",
    });
  });

  it("a reply queued while the turn completes the task is cancelled and the caller is told (ADR 0146)", async () => {
    const { runner, fake } = setup({
      planner: [[createTask], [text("Asked.")], [text("Got it.")]],
      writer: [
        [toolCall("update_task", { state: "completed", message: "Done." })],
        [text("Finished.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runOnce();
    const id = taskId();
    // What reply_task queues for a working task while its turn is yet to run.
    h.store.enqueue({
      thread: `task:${id}`,
      from: "planner",
      to: "writer",
      kind: "reply",
      body: "Make it shorter.",
      hops: 0,
    });
    await runner.runUntilIdle();

    expect(h.store.tasks.get(id)?.error).toBeUndefined();
    expect(h.store.tasks.get(id)).toMatchObject({
      state: "completed",
      result: "Done.",
    });
    // One turn (the tool call and its follow-up); the reply got none.
    expect(fake("writer").requests).toHaveLength(2);
    const reply = h.store
      .threadMessages(`task:${id}`)
      .find((m) => m.kind === "reply");
    expect(reply?.status).toBe("failed");
    const notice = h.store
      .threadMessages("t1")
      .find((m) => m.from === "writer");
    expect(notice?.body).toContain("completed");
    expect(notice?.body).toContain("1 queued message was not delivered");
  });

  it("a message the completing turn sends is delivered and not reported as lost (ADR 0146)", async () => {
    const { runner } = setup({
      planner: [
        [createTask],
        [text("Asked.")],
        [text("Noted.")],
        [text("Got it.")],
      ],
      writer: [
        [
          send("planner", "please check X"),
          toolCall("update_task", { state: "completed", message: "Done." }),
        ],
        [text("Finished.")],
      ],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();

    const id = taskId();
    expect(h.store.tasks.get(id)?.state).toBe("completed");
    const sent = h.store
      .threadMessages(`task:${id}`)
      .find((m) => m.body === "please check X");
    expect(h.store.get(sent?.id as string)?.status).toBe("done");
    const notice = h.store
      .threadMessages("t1")
      .find((m) => m.from === "writer");
    expect(notice?.body).toContain("completed");
    expect(notice?.body).not.toContain("not delivered");
  });

  it("replying to a task that is over still errors", async () => {
    const { runner, fake } = setup({
      planner: [[replyOutside], [text("Failed.")]],
      writer: [],
    });
    outsideWaiting();
    h.store.tasks.setState("t_0000face", "canceled");
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toBe(
      "error: task t_0000face is canceled, not waiting for input",
    );
    expect(messagesOn("t_0000face")).toEqual([]);
  });

  const replyWorking = async (wait: () => void) => {
    const { runner, fake } = setup({
      planner: [[replyOutside], [text("Failed.")]],
      writer: [],
    });
    outsideWaiting();
    h.store.tasks.setState("t_0000face", "working");
    wait();
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(messagesOn("t_0000face")).toEqual([]);
    return lastToolResult(fake("planner").requests[1]?.messages ?? []);
  };

  it("names the question a working task waits on, and who answers it (ADR 0144)", async () => {
    const out = await replyWorking(() => {
      pendingQuestion(h.store, "task:t_0000face", "q9");
    });
    expect(out).toBe(
      "error: task t_0000face waits on a human question (q9); only the human can answer it, on the page or with `pnpm cli answer q9 <option>`",
    );
  });

  it("names the approval a working task waits on", async () => {
    let id = "";
    const out = await replyWorking(() => {
      id = pendingApproval(h.store, "task:t_0000face", "writer").id;
    });
    expect(out).toBe(
      `error: task t_0000face waits on an approval (${id}); only the human decides it, on the page or with \`pnpm cli approve ${id}\``,
    );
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
        [
          toolCall("remember", {
            note: "intro drafted",
            scope: "role",
            topic: "drafts",
            description: "Drafts in progress",
          }),
        ],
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

describe("addressing a team from an agent (ADR 0096)", () => {
  /** Team dev: writer leads, planner is a member. */
  function devTeam() {
    mkdirSync(join(h.root, "teams", "dev"), { recursive: true });
    writeFileSync(
      join(h.root, "teams", "dev", "team.md"),
      "---\nname: Dev\ndescription: Builds things. Use to build.\nlead: writer\nmembers: [planner]\n---\nCharter.\n",
    );
  }

  /** The planner and writer of `setup`, with a gate that records its inputs. */
  function teamSetup(scripts: { planner: FakeScript; writer: FakeScript }) {
    devTeam();
    const seen: GateInput[] = [];
    const events = new EventBus();
    const out = h.setup(scripts, {
      events,
      gate: (real) => async (input) => {
        seen.push(input);
        return real(input);
      },
    });
    writerAccepts(["planner"]);
    recordTaskToolCalls(h.store, events);
    return { ...out, seen };
  }

  const toTeam = (name: string, extra: Record<string, unknown> = {}) =>
    toolCall(name, {
      ...(name === "create_task"
        ? { agent: "team:dev", input: "Draft the intro." }
        : { to: "team:dev", body: "Draft the intro." }),
      ...extra,
    });

  it("create_task to team:dev goes to the lead, which the gate and the task remember", async () => {
    const { runner, seen } = teamSetup({
      planner: [[toTeam("create_task")], [text("Asked.")], [text("Got it.")]],
      writer: [[text("Here is the intro.")]],
    });
    h.fromHuman("planner", "plan the post");
    await runner.runUntilIdle();

    const [task] = h.store.tasks.list();
    expect(task).toMatchObject({
      agent: "writer",
      team: "dev",
      requestedBy: "planner",
      state: "completed",
    });
    const [first] = h.store.threadMessages(`task:${task?.id}`);
    expect(first).toMatchObject({ to: "writer", team: "dev", kind: "task" });
    expect(
      seen.find(
        (i) => i.action.kind === "create_task" && i.agent === "planner",
      ),
    ).toMatchObject({ team: "dev" });
    // The lead's result reaches the caller in the caller's own thread.
    const notice = h.store
      .threadMessages("t1")
      .find((m) => m.from === "writer");
    expect(notice).toMatchObject({ to: "planner", kind: "reply" });
    expect(notice?.body).toContain("Here is the intro.");
  });

  it("refuses a lead that hands a task to its own team", async () => {
    const { runner, fake } = teamSetup({
      planner: [],
      writer: [[toTeam("create_task")], [text("Done.")]],
    });
    h.fromHuman("writer", "start");
    await runner.runUntilIdle();
    expect(lastToolResult(fake("writer").requests[1]?.messages ?? [])).toBe(
      "error: an agent cannot hand a task to itself",
    );
    expect(h.store.tasks.list()).toEqual([]);
  });

  it("send_message to team:dev queues the message for the lead with the team", async () => {
    const { runner } = teamSetup({
      planner: [[toTeam("send_message")], [text("Sent.")]],
      writer: [[text("Noted.")]],
    });
    h.fromHuman("planner", "tell the team");
    await runner.runUntilIdle();
    const sent = h.store.threadMessages("t1").find((m) => m.from === "planner");
    expect(sent).toMatchObject({ to: "writer", team: "dev" });
  });

  it("returns an error and creates no task for an unknown team", async () => {
    const { runner, fake } = teamSetup({
      planner: [
        [toolCall("create_task", { agent: "team:nope", input: "x" })],
        [text("Failed.")],
      ],
      writer: [],
    });
    h.fromHuman("planner", "plan");
    await runner.runUntilIdle();
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toBe(
      "error: unknown team 'nope'",
    );
    expect(h.store.tasks.list()).toEqual([]);
  });
});
