// A task whose message sits unclaimed, or claimed without progress, for longer
// than the stall limit is resumed once or failed, and its worktree is kept.
// The database stamps real time, so the checks run at an injected later "now".
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  listInstances,
  prunable,
  removeInstance,
} from "../src/adapters/claude/instances.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { ensureWorktree } from "../src/adapters/git/worktree.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { CancelRegistry, cancelThread } from "../src/core/app/cancel.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { releaseOrCancelled } from "../src/core/app/runners/release.ts";
import { settleAfterFailure, taskBody } from "../src/core/app/tasks.ts";
import { checkStalled, startWatchdog } from "../src/core/app/watchdog.ts";
import type { AgentRunner, TurnResult } from "../src/ports/runner.ts";
import type { Caller } from "../src/ports/store/task.ts";
import { systemClock, testClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => {
  vi.useRealTimers();
  h.cleanup();
});

const MIN = 60_000;
const N = 20;
const STALL = N * MIN;
const TIMEOUT = "claude timed out after 900000 ms";

/** A check time `minutes` after the database's stamps (which are real time). */
const later = (minutes: number) => Date.now() + minutes * MIN;
const PAST = N + 1;

function deps(over: Partial<Parameters<typeof checkStalled>[0]> = {}) {
  return {
    store: h.store,
    clock: systemClock,
    cancels: new CancelRegistry(systemClock),
    stallMs: STALL,
    parallel: 4,
    ...over,
  };
}

/** A task for the writer with its first message queued in its thread. */
function startTask(by: Caller = "human", working = true) {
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
  if (working) h.store.tasks.setState(task.id, "working");
  return { task, message };
}

const claim = () => {
  const m = h.store.claimNext();
  if (!m) throw new Error("nothing to claim");
  return m;
};

const inbox = (who: string) =>
  h.store
    .threadMessages("t1")
    .filter((m) => m.to === who)
    .map((m) => m.body);
const stalls = (id: string) =>
  h.store.tasks.events(id).filter((e) => e.type === "run.stalled");

describe("a task that stalls after a timeout and a resume", () => {
  it("fails with a stalled error when the resumed message is never claimed, and tells the caller", async () => {
    const ids = ["writer", "lead"];
    const agents = new Map(
      ids.map((id) => [id, new Agent({ dir: h.writeAgent(id, []) })]),
    );
    const native: AgentRunner = {
      deliver: async (message): Promise<TurnResult> =>
        releaseOrCancelled(h.store, message, TIMEOUT, { timedOut: true }),
    };
    const dispatcher = new Dispatcher({
      clock: systemClock,
      store: h.store,
      agents: (id) => agents.get(id),
      runners: { native },
      gate: prolog(join(h.root, "agents")).gate,
    });
    const { task, message } = startTask("lead", false);
    await dispatcher.runOnce();

    // Resumed once by the timeout, queued again, and nobody claims it.
    expect(h.store.get(message.id)).toMatchObject({
      status: "queued",
      attempts: 1,
    });
    expect(h.store.tasks.get(task.id)?.state).toBe("working");

    const found = checkStalled(deps(), later(PAST));

    expect(found).toMatchObject([{ kind: "unclaimed", task: { id: task.id } }]);
    expect(h.store.get(message.id)?.status).toBe("failed");
    const failed = h.store.tasks.get(task.id);
    expect(failed?.state).toBe("failed");
    expect(failed?.error).toMatch(
      /^stalled: queued \d+ min without being claimed$/,
    );
    expect(stalls(task.id)).toMatchObject([
      { data: { messageId: message.id, agent: "writer", resumed: false } },
    ]);
    expect(inbox("lead").at(-1)).toContain("stalled: queued");
    expect(
      h.store
        .threadMessages(task.thread)
        .filter((m) => m.status === "queued" || m.status === "claimed"),
    ).toEqual([]);
  });
});

describe("a claimed message with no progress", () => {
  it("is resumed once: queued again, a resumed event, the caller told, the task still working", () => {
    const { task, message } = startTask("lead");
    claim();

    const found = checkStalled(deps(), later(PAST));

    expect(found).toMatchObject([{ kind: "silent", task: { id: task.id } }]);
    expect(h.store.get(message.id)?.status).toBe("queued");
    expect(stalls(task.id)).toMatchObject([
      {
        data: {
          messageId: message.id,
          agent: "writer",
          kind: "silent",
          resumed: true,
        },
      },
    ]);
    const notice = inbox("lead").at(-1) ?? "";
    expect(notice).toContain(task.id);
    expect(notice).toContain("resumed");
    expect(h.store.tasks.get(task.id)?.state).toBe("working");
  });

  it("fails the task with 'stalled: no progress' when it goes silent again after the resume", () => {
    const { task, message } = startTask("lead");
    claim();
    checkStalled(deps(), later(PAST));
    claim();

    const found = checkStalled(deps(), later(PAST));

    expect(found).toMatchObject([{ kind: "silent" }]);
    expect(h.store.get(message.id)?.status).toBe("failed");
    const failed = h.store.tasks.get(task.id);
    expect(failed?.state).toBe("failed");
    expect(failed?.error).toMatch(/^stalled: no progress for \d+ min$/);
    expect(stalls(task.id).map((e) => e.data.resumed)).toEqual([true, false]);
    expect(inbox("lead").at(-1)).toContain("stalled: no progress");
  });

  it("fails instead of resuming when it used its last attempt", () => {
    const { task, message } = startTask("lead");
    for (let i = 1; i < h.store.maxAttempts; i++) {
      claim();
      h.store.release(message.id, "model down");
    }
    claim();
    expect(h.store.get(message.id)?.attempts).toBe(h.store.maxAttempts);

    checkStalled(deps(), later(PAST));

    expect(h.store.get(message.id)?.status).toBe("failed");
    expect(h.store.tasks.get(task.id)).toMatchObject({ state: "failed" });
    expect(stalls(task.id)).toMatchObject([{ data: { resumed: false } }]);
  });

  it("is a resume spent by an earlier timeout, so it fails at once", () => {
    const { task, message } = startTask("lead");
    claim();
    h.store.tasks.append(task.id, "run.timeout", {
      messageId: message.id,
      agent: "writer",
      error: TIMEOUT,
      count: 1,
      resumed: true,
    });

    checkStalled(deps(), later(PAST));

    expect(h.store.tasks.get(task.id)?.state).toBe("failed");
    expect(stalls(task.id)).toMatchObject([{ data: { resumed: false } }]);
  });
});

describe("the heartbeat of a running turn", () => {
  const toolResult = (messageId: string) =>
    ({
      type: "tool_result",
      agent: "writer",
      messageId,
      call: { id: "c1", name: "Read", args: {} },
      result: "ok",
    }) as const;

  function running() {
    const base = Date.now();
    let t = base;
    const registry = new CancelRegistry(testClock(() => t));
    const events = new EventBus();
    registry.follow(events);
    const { task, message } = startTask("lead");
    claim();
    registry.start(message.id);
    return {
      task,
      message,
      registry,
      events,
      at: (minutes: number) => {
        t = base + minutes * MIN;
      },
    };
  }

  it("a tool_result within the limit keeps a turn with an old claim alive", () => {
    const r = running();
    r.at(15);
    r.events.emit(toolResult(r.message.id));

    const found = checkStalled(deps({ cancels: r.registry }), later(PAST));

    expect(found).toEqual([]);
    expect(h.store.get(r.message.id)?.status).toBe("claimed");
    expect(stalls(r.task.id)).toEqual([]);
  });

  it("a model_call also counts as progress", () => {
    const r = running();
    r.at(15);
    r.events.emit({
      type: "model_call",
      agent: "writer",
      messageId: r.message.id,
      round: 1,
    });

    expect(checkStalled(deps({ cancels: r.registry }), later(PAST))).toEqual(
      [],
    );
  });

  it("turn_metrics alone is not progress: the turn counts as silent", () => {
    const r = running();
    r.at(15);
    r.events.emit({
      type: "turn_metrics",
      agent: "writer",
      messageId: r.message.id,
      metrics: {} as never,
    });

    const found = checkStalled(deps({ cancels: r.registry }), later(PAST));

    expect(found).toMatchObject([{ kind: "silent" }]);
    expect(stalls(r.task.id)).toMatchObject([{ data: { resumed: true } }]);
  });

  it("resuming a silent running turn aborts it with the stall reason and leaves the release to the turn, with no second notice", () => {
    const r = running();
    const signal = r.registry.start(r.message.id);

    checkStalled(deps({ cancels: r.registry }), later(PAST));

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBeInstanceOf(Error);
    expect((signal.reason as Error).message).toContain("no progress");
    expect(stalls(r.task.id)).toMatchObject([{ data: { resumed: true } }]);
    const before = inbox("lead").length;
    expect(before).toBe(1);
    // Still the old turn's claim: it winds down and releases it itself.
    expect(h.store.get(r.message.id)?.status).toBe("claimed");

    const result = releaseOrCancelled(
      h.store,
      r.message,
      (signal.reason as Error).message,
    );
    expect(result.status).toBe("released");
    settleAfterFailure(h.store, r.message, "released", result.error ?? "x");

    expect(h.store.get(r.message.id)?.status).toBe("queued");
    expect(inbox("lead")).toHaveLength(before);
    expect(h.store.tasks.get(r.task.id)?.state).toBe("working");
  });

  it("an aborted turn still winding down cannot be overtaken: the message is not claimable until the turn releases it, and the new claim is left alone", () => {
    const r = running();
    const oldSignal = r.registry.start(r.message.id);
    const cancels = deps({ cancels: r.registry });

    checkStalled(cancels, later(PAST));

    // The old process is still exiting; nothing can claim the message yet.
    expect(h.store.claimNext("writer")).toBeNull();

    // The old turn releases it, and the dispatcher claims it again.
    const old = releaseOrCancelled(h.store, r.message, "stalled");
    expect(old.status).toBe("released");
    const reclaimed = claim();
    expect(reclaimed.id).toBe(r.message.id);
    const newSignal = r.registry.start(r.message.id);

    // The old turn's cleanup runs after the new turn began.
    settleAfterFailure(h.store, r.message, "released", "stalled");
    r.registry.done(r.message.id, oldSignal);

    expect(h.store.get(r.message.id)).toMatchObject({
      status: "claimed",
      attempts: 2,
    });
    expect(h.store.tasks.get(r.task.id)?.state).toBe("working");
    expect(newSignal.aborted).toBe(false);
    expect(r.registry.size).toBe(1);
    expect(r.registry.lastBeat(r.message.id)).toBeDefined();
    expect(stalls(r.task.id)).toHaveLength(1);
  });

  it("an orphaned claim, with no turn in this process, is released by the watchdog", () => {
    const { task, message } = startTask("lead");
    claim();

    checkStalled(deps(), later(PAST));

    expect(h.store.get(message.id)?.status).toBe("queued");
    expect(stalls(task.id)).toMatchObject([{ data: { resumed: true } }]);
  });
});

describe("work that is not stuck is left alone", () => {
  const untouched = (messageId: string, status: string, taskId?: string) => {
    expect(h.store.get(messageId)?.status).toBe(status);
    if (taskId) expect(stalls(taskId)).toEqual([]);
  };

  it("a message queued for less than the limit", () => {
    const { task, message } = startTask();

    expect(checkStalled(deps(), later(N - 1))).toEqual([]);
    untouched(message.id, "queued", task.id);
    expect(checkStalled(deps(), later(PAST))).toHaveLength(1);
  });

  it("a task still submitted, waiting at its agent's task limit", () => {
    const { task, message } = startTask("human", false);
    expect(h.store.tasks.get(task.id)?.state).toBe("submitted");

    expect(checkStalled(deps(), later(PAST))).toEqual([]);
    untouched(message.id, "queued", task.id);
    expect(h.store.tasks.get(task.id)?.state).toBe("submitted");

    h.store.tasks.setState(task.id, "working");
    expect(checkStalled(deps(), later(PAST))).toHaveLength(1);
  });

  it("an agent busy with a claimed message in another thread", () => {
    const other = h.store.enqueue({
      thread: "elsewhere",
      from: "human",
      to: "writer",
      kind: "tell",
      body: "other work",
      hops: 0,
    });
    claim();
    const { task, message } = startTask();

    expect(checkStalled(deps(), later(PAST))).toEqual([]);
    untouched(message.id, "queued", task.id);
    untouched(other.id, "claimed");

    h.store.complete(other.id);
    expect(checkStalled(deps(), later(PAST))).toHaveLength(1);
  });

  it("no free slot: as many running turns as the parallel limit", () => {
    const registry = new CancelRegistry(systemClock);
    registry.start("some-other-turn");
    const { task, message } = startTask();
    const busy = deps({ cancels: registry, parallel: 1 });

    expect(registry.size).toBe(1);
    expect(checkStalled(busy, later(PAST))).toEqual([]);
    untouched(message.id, "queued", task.id);

    registry.done("some-other-turn");
    expect(checkStalled(busy, later(PAST))).toHaveLength(1);
  });

  it("messages the dispatcher leaves queued while the rules do not load", async () => {
    let broken = true;
    const { runner } = h.setup(
      { writer: () => [text("done")] },
      {
        gate: (gate) => (input) =>
          broken
            ? Promise.resolve({ decision: "deny", rule: "rules_error/0" })
            : gate(input),
      },
    );
    const tasks = [startTask().task, startTask().task];
    const watch = deps({ holding: () => runner.holding });
    expect((await runner.runUntilIdle({ parallel: 4 })).stopped).toBe("paused");

    expect(checkStalled(watch, later(PAST))).toEqual([]);
    expect(tasks.map((t) => h.store.tasks.get(t.id)?.state)).toEqual([
      "working",
      "working",
    ]);

    broken = false;
    await runner.runOnce();
    expect(checkStalled(watch, later(PAST))).toHaveLength(1);
  });

  /** The gate answer when an agent's rules do not load. */
  const rulesError = { decision: "deny", rule: "rules_error/0" } as const;

  it("messages of an agent whose rules do not load, while another agent's do", async () => {
    const { runner, outcomes } = h.setup(
      { planner: [[text("done")]] },
      {
        gate: (gate) => (input) =>
          input.agent === "writer" ? Promise.resolve(rulesError) : gate(input),
      },
    );
    // Claimed in one pass: the writer's first, then the planner's.
    const tasks = [startTask().task, startTask().task];
    h.fromHuman("planner", "hello", "plain");
    expect((await runner.runUntilIdle({ parallel: 4 })).stopped).toBe("paused");
    expect(outcomes.map((o) => [o.message.to, o.status])).toEqual([
      ["planner", "done"],
    ]);

    expect(runner.holding).toBe(true);
    const watch = deps({ holding: () => runner.holding });
    expect(checkStalled(watch, later(PAST))).toEqual([]);
    expect(tasks.map((t) => h.store.tasks.get(t.id)?.state)).toEqual([
      "working",
      "working",
    ]);
  });

  it("an agent whose rules do not load does not pause the queue for the others", async () => {
    let broken = true;
    const { runner, outcomes } = h.setup(
      { writer: () => [text("done")], planner: [[text("done")]] },
      {
        gate: (gate) => (input) =>
          broken && input.agent === "writer"
            ? Promise.resolve(rulesError)
            : gate(input),
      },
    );
    // The broken agent's message is first in the queue.
    const { task, message } = startTask();
    h.fromHuman("planner", "hello", "plain");

    expect((await runner.runUntilIdle({ parallel: 1 })).stopped).toBe("paused");
    expect(outcomes.map((o) => [o.message.to, o.status])).toEqual([
      ["planner", "done"],
    ]);
    expect(h.store.get(message.id)).toMatchObject({
      status: "queued",
      attempts: 0,
    });
    expect(runner.holding).toBe(true);
    const watch = deps({ holding: () => runner.holding });
    expect(checkStalled(watch, later(PAST))).toEqual([]);
    expect(h.store.tasks.get(task.id)?.state).toBe("working");

    broken = false;
    await runner.runUntilIdle({ parallel: 1 });
    expect(h.store.get(message.id)?.status).toBe("done");
  });

  it("a held agent is asked again after a turn ends, before another agent's backlog is empty", async () => {
    let broken = true;
    const { runner, outcomes } = h.setup(
      {
        writer: () => [text("done")],
        planner: () => {
          // Fixed in the middle of the pass.
          broken = false;
          return [text("done")];
        },
      },
      {
        gate: (gate) => (input) =>
          broken && input.agent === "writer"
            ? Promise.resolve(rulesError)
            : gate(input),
      },
    );
    // The broken agent's message is first in the queue.
    startTask();
    h.fromHuman("planner", "one", "a");
    h.fromHuman("planner", "two", "b");
    h.fromHuman("planner", "three", "c");

    const pass = await runner.runUntilIdle({ parallel: 1, pollMs: 0 });

    expect(outcomes.map((o) => [o.message.to, o.status])).toEqual([
      ["planner", "done"],
      ["writer", "done"],
      ["planner", "done"],
      ["planner", "done"],
    ]);
    expect(pass.stopped).toBe("idle");
  });

  it("held messages filling the parallel slots do not starve another agent", async () => {
    let broken = true;
    const { runner, outcomes } = h.setup(
      {
        writer: () => [text("done")],
        editor: () => [text("done")],
        planner: [[text("done")]],
      },
      {
        gate: (gate) => (input) =>
          broken && input.agent !== "planner"
            ? Promise.resolve(rulesError)
            : gate(input),
      },
    );
    const held = [
      h.fromHuman("writer", "one", "a"),
      h.fromHuman("editor", "two", "b"),
    ];
    h.fromHuman("planner", "hello", "plain");

    expect((await runner.runUntilIdle({ parallel: 2 })).stopped).toBe("paused");
    expect(outcomes.map((o) => [o.message.to, o.status])).toEqual([
      ["planner", "done"],
    ]);
    for (const m of held) {
      expect(h.store.get(m.id)).toMatchObject({
        status: "queued",
        attempts: 0,
      });
    }

    broken = false;
    await runner.runUntilIdle({ parallel: 2 });
    expect(held.map((m) => h.store.get(m.id)?.status)).toEqual([
      "done",
      "done",
    ]);
  });

  it("a fixed agent runs while another agent's long turn still runs", async () => {
    let broken = true;
    let end = () => {};
    const long = new Promise<void>((resolve) => {
      end = resolve;
    });
    const { runner, outcomes } = h.setup(
      {
        writer: () => [text("done")],
        planner: async () => {
          await long;
          return [text("done")];
        },
      },
      {
        gate: (gate) => (input) => {
          if (!broken || input.agent !== "writer") return gate(input);
          // Fixed right after this answer.
          broken = false;
          return Promise.resolve(rulesError);
        },
      },
    );
    startTask();
    h.fromHuman("planner", "hello", "plain");

    const pass = runner.runUntilIdle({ parallel: 2, pollMs: 10 });
    try {
      await vi.waitFor(() =>
        expect(outcomes.map((o) => o.message.to)).toEqual(["writer"]),
      );
    } finally {
      end();
    }
    expect((await pass).stopped).toBe("idle");
  });

  it("stops holding when the broken agent's queued messages are cancelled", async () => {
    const { runner } = h.setup(
      {},
      { gate: () => () => Promise.resolve(rulesError) },
    );
    const { task, message } = startTask();
    expect((await runner.runUntilIdle()).stopped).toBe("paused");
    expect(runner.holding).toBe(true);

    cancelThread(
      {
        store: h.store,
        cancels: new CancelRegistry(systemClock),
        events: new EventBus(),
      },
      task.thread,
    );

    expect(h.store.get(message.id)?.status).not.toBe("queued");
    expect(runner.holding).toBe(false);
  });

  it("stops holding when the broken agent is removed", async () => {
    const agents = new Map([
      ["writer", new Agent({ dir: h.writeAgent("writer", []) })],
    ]);
    const runner = new Dispatcher({
      clock: systemClock,
      store: h.store,
      agents: (id) => agents.get(id),
      runners: {},
      gate: () => Promise.resolve(rulesError),
    });
    startTask();
    expect((await runner.runUntilIdle()).stopped).toBe("paused");
    expect(runner.holding).toBe(true);

    agents.delete("writer");

    expect(runner.holding).toBe(false);
  });

  it("messages the dispatcher leaves queued while it waits for a restart", async () => {
    const { runner } = h.setup({ writer: [[text("unused")]] });
    const { task, message } = startTask();
    let hold = true;
    const watch = deps({ holding: () => runner.holding });
    const held = await runner.runUntilIdle({ hold: () => hold });
    expect(held).toEqual({ turns: 0, stopped: "held" });

    expect(checkStalled(watch, later(PAST))).toEqual([]);
    untouched(message.id, "queued", task.id);

    hold = false;
    expect(checkStalled(watch, later(PAST))).toHaveLength(1);
  });

  it("messages in a thread that is not a task", () => {
    const queued = h.fromHuman("writer", "hello", "plain");
    const claimed = h.fromHuman("planner", "hi", "plain");
    h.store.claimNext("planner");

    expect(checkStalled(deps(), later(PAST))).toEqual([]);
    untouched(queued.id, "queued");
    untouched(claimed.id, "claimed");
  });
});

describe("the watchdog timer", () => {
  it("starts no timer with a limit of 0, and stop clears the one it started", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });

    const off = startWatchdog(deps({ stallMs: 0 }));
    expect(vi.getTimerCount()).toBe(0);
    off();

    const stop = startWatchdog(deps());
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("checks on its interval, at the injected time", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { task } = startTask();
    const stop = startWatchdog(deps({ clock: testClock(() => later(PAST)) }));

    vi.advanceTimersByTime(MIN);
    stop();

    expect(h.store.tasks.get(task.id)?.state).toBe("failed");
  });
});

describe("the worktree of a task that stalled is kept", () => {
  it("is kept, not prunable, and cannot be removed", () => {
    const id = "t_0000d00d";
    gitRepo(join(h.root, "repo"));
    mkdirSync(join(h.root, "agents", "res"), { recursive: true });
    writeFileSync(
      join(h.root, "agents", "res", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\nkind: instantiated\n---\nWork.\n",
    );
    const worktrees = join(h.root, "data", "worktrees");
    ensureWorktree("res", join(h.root, "repo"), worktrees, `task:${id}`);
    h.store.tasks.create({
      id,
      agent: "res",
      requestedBy: "human",
      input: "x",
    });
    h.store.tasks.setState(id, "working");
    h.store.tasks.append(id, "run.stalled", {
      messageId: "m1",
      agent: "res",
      kind: "unclaimed",
      error: "queued 21 min without being claimed",
      minutes: 21,
      resumed: false,
    });
    h.store.tasks.setState(id, "failed", { error: "stalled: queued 21 min" });

    const found = listInstances({
      store: h.store,
      definitions: fsDefinitions(join(h.root, "agents")),
      worktreesDir: worktrees,
    }).find((i) => i.thread === `task:${id}`);
    if (!found) throw new Error("no instance");

    expect(found.kept).toBe(true);
    expect(prunable(found)).toBe(false);
    expect(() => removeInstance(found)).toThrow();
  });
});
