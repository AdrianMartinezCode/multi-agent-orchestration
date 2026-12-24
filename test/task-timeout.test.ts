// A Claude turn stopped by the runner's turn timer gets the task one retry; a
// second timeout fails the task and keeps its worktree.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listInstances,
  prunable,
  removeInstance,
} from "../src/adapters/claude/instances.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { ensureWorktree } from "../src/adapters/git/worktree.ts";
import { commitTurn } from "../src/core/app/commit.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { releaseOrCancelled } from "../src/core/app/runners/release.ts";
import { feedSince } from "../src/core/app/task-feed.ts";
import { taskBody } from "../src/core/app/tasks.ts";
import type { Envelope } from "../src/core/domain/types.ts";
import type { AgentRunner, TurnResult } from "../src/ports/runner.ts";
import type { Caller } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

const TIMEOUT = "claude timed out after 900000 ms";

/** The runner's resume note, read from the module the feature adds. */
async function noteFor(message: Envelope) {
  const { resumeNote } = await import("../src/core/app/task-timeout.ts");
  return resumeNote(h.store, message);
}

type Step = (message: Envelope) => TurnResult;

/** What a runner reports when its own turn timer stopped the turn. */
const timesOut: Step = (m) =>
  releaseOrCancelled(h.store, m, TIMEOUT, { timedOut: true });
/** A release for any other reason. */
const releases =
  (error: string): Step =>
  (m) =>
    releaseOrCancelled(h.store, m, error);
const finishes: Step = (m) => {
  commitTurn(h.store, {
    trigger: m,
    agent: m.to,
    output: "All done.",
    toolCalls: [],
    outgoing: [],
  });
  return { status: "done", output: "All done." };
};

/**
 * A dispatcher whose runner plays `steps` for the writer's deliveries, the
 * last one for every delivery after; other agents' messages just complete.
 */
function setup(steps: Step[], taskLimits: Record<string, number> = {}) {
  const ids = ["writer", "lead"];
  const agents = new Map(
    ids.map((id) => [id, new Agent({ dir: h.writeAgent(id, []) })]),
  );
  const delivered: Envelope[] = [];
  const notes: (string | undefined)[] = [];
  const native: AgentRunner = {
    deliver: async (message) => {
      if (message.to !== "writer") {
        h.store.complete(message.id);
        return { status: "done" };
      }
      delivered.push(message);
      notes.push(await noteFor(message));
      const step = steps[delivered.length - 1] ?? steps.at(-1);
      return (step as Step)(message);
    },
  };
  const dispatcher = new Dispatcher({
    clock: systemClock,
    store: h.store,
    agents: (id) => agents.get(id),
    runners: { native },
    gate: prolog(join(h.root, "agents")).gate,
    taskLimits: () => taskLimits,
  });
  return { dispatcher, delivered, notes };
}

/** A task for the writer, with its first message queued in its thread. */
function startTask(by: Caller = "human") {
  const task = h.store.tasks.create({
    agent: "writer",
    requestedBy: by,
    input: "Draft the intro.",
    ...(by === "lead" && { replyThread: "t1" }),
  });
  const message = h.store.enqueue({
    thread: task.thread,
    from: by,
    to: "writer",
    kind: "task",
    body: taskBody(task),
    hops: 0,
  });
  return { task, message };
}

const inbox = (who: string) =>
  h.store
    .threadMessages("t1")
    .filter((m) => m.to === who)
    .map((m) => m.body);
const timeouts = (id: string) =>
  h.store.tasks.events(id).filter((e) => e.type === "run.timeout");

describe("a timed-out turn is resumed once", () => {
  it("a single timeout resumes the message once, with a note, and the task completes", async () => {
    const { dispatcher, delivered, notes } = setup([timesOut, finishes]);
    const { task, message } = startTask();
    await dispatcher.runUntilIdle();

    expect(delivered.map((m) => m.id)).toEqual([message.id, message.id]);
    expect(notes[0]).toBeUndefined();
    expect(notes[1]).toContain("commit your work first");
    expect(notes[1]).toContain("short turns");
    expect(h.store.tasks.get(task.id)?.state).toBe("completed");
    expect(timeouts(task.id)).toMatchObject([
      {
        data: {
          messageId: message.id,
          agent: "writer",
          error: TIMEOUT,
          count: 1,
        },
      },
    ]);
  });

  it("the resumed message is claimed again when its agent is at max_concurrent_tasks 1", async () => {
    // Its own working task must not hold the slot it waits for (t_8880f11d).
    const { dispatcher, delivered } = setup([timesOut, finishes], {
      writer: 1,
    });
    const { task, message } = startTask();
    await dispatcher.runUntilIdle();

    expect(delivered.map((m) => m.id)).toEqual([message.id, message.id]);
    expect(h.store.get(message.id)?.status).toBe("done");
    expect(h.store.tasks.get(task.id)?.state).toBe("completed");
  });

  it("the first timeout tells an agent caller it was resumed, and the task keeps working", async () => {
    const { dispatcher } = setup([timesOut]);
    const { task } = startTask("lead");
    await dispatcher.runOnce();

    expect(inbox("lead")).toEqual([
      `Task ${task.id} (writer) timed out (${TIMEOUT}) and was resumed once. Nothing to do; it fails if it times out again.`,
    ]);
    expect(h.store.tasks.get(task.id)?.state).toBe("working");
  });

  it("a second timeout fails the message after two attempts and the task, and tells the caller", async () => {
    const { dispatcher, delivered } = setup([timesOut]);
    const { task, message } = startTask("lead");
    await dispatcher.runUntilIdle();

    expect(delivered).toHaveLength(2);
    expect(h.store.get(message.id)).toMatchObject({
      status: "failed",
      attempts: 2,
    });
    const failed = h.store.tasks.get(task.id);
    expect(failed?.state).toBe("failed");
    expect(failed?.error).toBe(`timed out twice: ${TIMEOUT}`);
    expect(timeouts(task.id).map((e) => e.data.count)).toEqual([1, 2]);
    expect(inbox("lead").at(-1)).toBe(
      `Task ${task.id} (writer) failed: timed out twice: ${TIMEOUT}`,
    );
  });

  it("a second timeout fails the task even while its thread has other work, and ends the subtasks", async () => {
    const { dispatcher } = setup([timesOut]);
    const { task } = startTask("lead");
    const other = h.store.enqueue({
      thread: task.thread,
      from: "lead",
      to: "writer",
      kind: "tell",
      body: "also this",
      hops: 0,
    });
    const sub = h.store.tasks.create({
      agent: "helper",
      requestedBy: "writer",
      input: "look it up",
      parentTaskId: task.id,
      replyThread: task.thread,
    });
    h.store.tasks.setState(sub.id, "working");
    await dispatcher.runUntilIdle();

    expect(h.store.tasks.get(task.id)?.state).toBe("failed");
    expect(h.store.tasks.get(sub.id)?.state).toBe("canceled");
    expect(h.store.get(other.id)?.status).not.toBe("queued");
    expect(
      h.store.threadMessages(task.thread).filter((m) => m.status === "queued"),
    ).toEqual([]);
  });

  it("an outside caller reads both timeouts and the failure in its feed", async () => {
    const { dispatcher } = setup([timesOut]);
    const { task } = startTask("external:term");
    await dispatcher.runUntilIdle();

    const { lines } = feedSince(h.store, "external:term", 0);
    const head = `[writer · ${task.id}]`;
    expect(lines.filter((l) => l.includes("timed out"))).toEqual([
      `${head} timed out, resumed once: ${TIMEOUT}`,
      `${head} timed out again: ${TIMEOUT}`,
      `${head} failed: timed out twice: ${TIMEOUT}`,
    ]);
  });

  describe("a timeout on the last attempt is not a resume", () => {
    const steps = [releases("model down"), releases("model down"), timesOut];

    it("fails the task with the plain error, tells the caller, and says nothing about a resume", async () => {
      const { dispatcher, delivered } = setup(steps);
      const { task, message } = startTask("lead");
      await dispatcher.runUntilIdle();

      expect(delivered).toHaveLength(3);
      expect(h.store.get(message.id)).toMatchObject({
        status: "failed",
        attempts: 3,
      });
      expect(h.store.tasks.get(task.id)).toMatchObject({
        state: "failed",
        error: TIMEOUT,
      });
      expect(inbox("lead")).toEqual([
        `Task ${task.id} (writer) failed: ${TIMEOUT}`,
      ]);
      // The event stays, so the failed task keeps its worktree.
      expect(timeouts(task.id)).toMatchObject([
        { data: { messageId: message.id, error: TIMEOUT, resumed: false } },
      ]);
    });

    it("an outside caller's feed does not read it as resumed", async () => {
      const { dispatcher } = setup(steps);
      const { task } = startTask("external:term");
      await dispatcher.runUntilIdle();

      const lines = feedSince(h.store, "external:term", 0).lines;
      expect(lines.join("\n")).not.toContain("resumed");
      expect(lines.slice(-2)).toEqual([
        `[writer · ${task.id}] timed out, no attempts left: ${TIMEOUT}`,
        `[writer · ${task.id}] failed: ${TIMEOUT}`,
      ]);
    });

    it("sends no resume notice when the thread has other work and the task is working", async () => {
      // The task's own message fails its way; the other message just finishes.
      const mine = [releases("model down"), releases("model down"), timesOut];
      let own = 0;
      const { dispatcher } = setup([
        (m) => (m.kind === "task" ? (mine[own++] as Step)(m) : finishes(m)),
      ]);
      const { task } = startTask("lead");
      h.store.enqueue({
        thread: task.thread,
        from: "lead",
        to: "writer",
        kind: "tell",
        body: "also this",
        hops: 0,
      });
      await dispatcher.runUntilIdle();

      expect(own).toBe(3);
      expect(inbox("lead").join("\n")).not.toContain("resumed");
    });
  });

  it("a release that is not a timeout is unchanged: three deliveries, no note, the last error", async () => {
    const { dispatcher, delivered, notes } = setup([releases("model down")]);
    const { task } = startTask("lead");
    await dispatcher.runUntilIdle();

    expect(delivered).toHaveLength(3);
    expect(notes).toEqual([undefined, undefined, undefined]);
    expect(h.store.tasks.events(task.id).map((e) => e.type)).not.toContain(
      "run.timeout",
    );
    expect(h.store.tasks.get(task.id)).toMatchObject({
      state: "failed",
      error: "model down",
    });
    expect(inbox("lead").at(-1)).toBe(
      `Task ${task.id} (writer) failed: model down`,
    );
  });
});

describe("the worktree of a task that timed out twice is kept", () => {
  /** A task `res` ran in its own worktree, failed, with no work waiting. */
  function failedTask(id: string, timedOut: boolean) {
    const worktrees = join(h.root, "data", "worktrees");
    ensureWorktree("res", join(h.root, "repo"), worktrees, `task:${id}`);
    h.store.tasks.create({
      id,
      agent: "res",
      requestedBy: "human",
      input: "x",
    });
    h.store.tasks.setState(id, "working");
    if (timedOut) {
      h.store.tasks.append(id, "run.timeout", {
        messageId: "m1",
        agent: "res",
        error: TIMEOUT,
        count: 1,
      });
      h.store.tasks.append(id, "run.timeout", {
        messageId: "m1",
        agent: "res",
        error: TIMEOUT,
        count: 2,
      });
    }
    h.store.tasks.setState(id, "failed", { error: "boom" });
  }

  const instance = (id: string) => {
    const found = listInstances({
      store: h.store,
      definitions: fsDefinitions(join(h.root, "agents")),
      worktreesDir: join(h.root, "data", "worktrees"),
    }).find((i) => i.thread === `task:${id}`);
    if (!found) throw new Error(`no instance for ${id}`);
    return found;
  };

  beforeEach(() => {
    gitRepo(join(h.root, "repo"));
    mkdirSync(join(h.root, "agents", "res"), { recursive: true });
    writeFileSync(
      join(h.root, "agents", "res", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\nkind: instantiated\n---\nWork.\n",
    );
  });

  it("is kept, not prunable, and cannot be removed", () => {
    failedTask("t_0000dead", true);
    const i = instance("t_0000dead");
    expect(i).toMatchObject({ dirty: false, ahead: 0, pending: 0 });
    expect(i.kept).toBe(true);
    expect(prunable(i)).toBe(false);
    expect(() => removeInstance(i)).toThrow();
  });

  it("a task that failed without a timeout is still prunable", () => {
    failedTask("t_0000beef", false);
    const i = instance("t_0000beef");
    expect(i.kept).toBe(false);
    expect(prunable(i)).toBe(true);
    expect(() => removeInstance(i)).not.toThrow();
  });
});
