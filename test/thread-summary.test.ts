import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { Envelope } from "../src/core/domain/types.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

let store: SqliteStore;

beforeEach(() => {
  store = new SqliteStore(":memory:");
});

afterEach(() => {
  vi.useRealTimers();
  store.close();
});

const summary = (thread: string) => {
  const found = store.threads().find((t) => t.id === thread);
  if (!found) throw new Error(`no thread ${thread}`);
  return found;
};

const tell = (thread: string, to: string, from = "human"): Envelope =>
  store.enqueue({ thread, from, to, kind: "tell", body: "Hi", hops: 0 });

/** Claims the one queued message to `to` and completes it. */
const finish = (to: string) => {
  const claimed = store.claimNext(to);
  if (!claimed) throw new Error(`nothing queued for ${to}`);
  store.complete(claimed.id);
  return claimed;
};

const turn = (msg: Envelope, agent: string, costUsd?: number) =>
  store.saveTurn({
    messageId: msg.id,
    agent,
    outputText: "ok",
    toolCalls: [],
    metrics: {
      inputTokens: 1,
      cachedTokens: 0,
      outputTokens: 1,
      durationMs: 5,
      ...(costUsd !== undefined && { costUsd }),
    },
  });

const ask = (msg: Envelope, id: string) =>
  store.questions.add({
    id,
    agent: msg.to,
    thread: msg.thread,
    messageId: msg.id,
    question: "Which one?",
    options: [],
    multiple: false,
  });

const approval = (msg: Envelope, key: string) =>
  store.approvals.request({
    agent: msg.to,
    thread: msg.thread,
    messageId: msg.id,
    action: "send_message",
    args: {},
    key,
    rule: "ask_rule/0",
  }).approval;

const taskWithMessage = (opts: { budgetUsd?: number } = {}) => {
  const task = store.tasks.create({
    agent: "researcher",
    requestedBy: "human",
    input: "Survey queue designs",
    ...opts,
  });
  const msg = store.enqueue({
    thread: task.thread,
    from: "human",
    to: "researcher",
    kind: "task",
    body: "Survey queue designs",
    hops: 0,
  });
  return { task, msg };
};

describe("thread summary cost", () => {
  it("sums the cost of the thread's committed turns", () => {
    const a = tell("t1", "planner");
    const b = tell("t1", "writer");
    turn(a, "planner", 0.25);
    turn(b, "writer", 0.5);
    expect(summary("t1").costUsd).toBeCloseTo(0.75, 10);
  });

  it("uses the task's cost when it is larger than the turns' sum, never both", () => {
    const { task, msg } = taskWithMessage();
    turn(msg, "researcher", 0.25);
    store.tasks.addCost(task.id, 0.4);
    expect(summary(task.thread).costUsd).toBeCloseTo(0.4, 10);
  });

  it("keeps the turns' sum when the task's cost is smaller", () => {
    const { task, msg } = taskWithMessage();
    turn(msg, "researcher", 0.5);
    store.tasks.addCost(task.id, 0.1);
    expect(summary(task.thread).costUsd).toBeCloseTo(0.5, 10);
  });

  it("omits the cost when no turn reported one", () => {
    const msg = tell("t1", "planner");
    turn(msg, "planner");
    expect("costUsd" in summary("t1")).toBe(false);
  });

  it("omits the cost when the reported costs are zero", () => {
    const msg = tell("t1", "planner");
    turn(msg, "planner", 0);
    expect("costUsd" in summary("t1")).toBe(false);
  });
});

describe("thread summary budget", () => {
  it("reports the budget of the task that owns the thread", () => {
    const { task } = taskWithMessage({ budgetUsd: 2.5 });
    expect(summary(task.thread).budgetUsd).toBe(2.5);
  });

  it("omits the budget when the task has none, and for a plain thread", () => {
    const { task } = taskWithMessage();
    tell("t1", "planner");
    expect("budgetUsd" in summary(task.thread)).toBe(false);
    expect("budgetUsd" in summary("t1")).toBe(false);
  });
});

describe("thread summary active agents", () => {
  it("lists the distinct agents with queued or claimed messages, in message order", () => {
    tell("t1", "writer");
    tell("t1", "planner");
    tell("t1", "writer");
    store.claimNext("planner");
    expect(summary("t1").activeAgents).toEqual(["writer", "planner"]);
  });

  it("leaves out agents whose messages are done or failed", () => {
    tell("t1", "writer");
    const failing = tell("t1", "planner");
    tell("t1", "reviewer");
    finish("writer");
    store.fail(failing.id, "boom");
    expect(summary("t1").activeAgents).toEqual(["reviewer"]);
  });

  it("leaves out human and external recipients", () => {
    tell("t1", "writer");
    tell("t1", "human", "writer");
    tell("t1", "external:term", "writer");
    expect(summary("t1").activeAgents).toEqual(["writer"]);
  });

  it("is empty when nothing is queued or claimed", () => {
    tell("t1", "writer");
    finish("writer");
    expect(summary("t1").activeAgents).toEqual([]);
  });
});

describe("thread summary last agent", () => {
  it("is the agent of the newest committed turn", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T10:00:00.000Z"));
    const a = tell("t1", "planner");
    const b = tell("t1", "writer");
    turn(b, "writer");
    vi.setSystemTime(new Date("2026-01-01T10:05:00.000Z"));
    turn(a, "planner");
    expect(summary("t1").lastAgent).toBe("planner");
  });

  it("is omitted when the thread has no turn", () => {
    tell("t1", "planner");
    expect("lastAgent" in summary("t1")).toBe(false);
  });
});

describe("thread summary needs you", () => {
  it("counts pending questions and pending approvals", () => {
    const msg = tell("t1", "planner");
    ask(msg, "q1");
    ask(msg, "q2");
    approval(msg, "k1");
    expect(summary("t1").needsYou).toBe(3);
  });

  it("does not count answered questions or decided approvals", () => {
    const msg = tell("t1", "planner");
    ask(msg, "q1");
    ask(msg, "q2");
    const a1 = approval(msg, "k1");
    approval(msg, "k2");
    store.questions.answer("q1", "the first");
    store.approvals.decide(a1.id, true);
    expect(summary("t1").needsYou).toBe(2);
  });
});

describe("thread summary failed", () => {
  it("is true when a message failed and nothing later was done", () => {
    const msg = tell("t1", "planner");
    store.fail(msg.id, "boom");
    expect(summary("t1").failed).toBe(true);
  });

  it("is cleared when a later message to the same agent is done", () => {
    const first = tell("t1", "planner");
    store.fail(first.id, "boom");
    tell("t1", "planner");
    finish("planner");
    expect(summary("t1").failed).toBe(false);
  });

  it("stays true when the later done message went to another agent", () => {
    const first = tell("t1", "planner");
    store.fail(first.id, "boom");
    tell("t1", "writer");
    finish("writer");
    expect(summary("t1").failed).toBe(true);
  });

  it("stays true when the done message to the same agent came before the failure", () => {
    tell("t1", "planner");
    finish("planner");
    const second = tell("t1", "planner");
    store.fail(second.id, "boom");
    expect(summary("t1").failed).toBe(true);
  });

  it("is true when the thread's task failed", () => {
    const { task, msg } = taskWithMessage();
    finish("researcher");
    store.tasks.setState(task.id, "working");
    store.tasks.setState(task.id, "failed", { error: "gave up" });
    expect(store.get(msg.id)?.status).toBe("done");
    expect(summary(task.thread).failed).toBe(true);
  });

  it("is false for a healthy thread", () => {
    tell("t1", "planner");
    finish("planner");
    expect(summary("t1").failed).toBe(false);
  });
});

describe("thread summary shape", () => {
  it("has no cost, budget or last agent, no active agents and nothing to do on an untouched thread", () => {
    tell("t1", "human", "planner");
    const s = summary("t1");
    expect(s).toMatchObject({ activeAgents: [], needsYou: 0, failed: false });
    expect("costUsd" in s).toBe(false);
    expect("budgetUsd" in s).toBe(false);
    expect("lastAgent" in s).toBe(false);
    // Workflow and step are added by GET /api/threads (test/workflow-runs.test.ts).
    expect("workflow" in s).toBe(false);
    expect("step" in s).toBe(false);
  });

  it("keeps the numbers of two threads apart", () => {
    const a = tell("t1", "planner");
    const b = tell("t2", "writer");
    turn(a, "planner", 0.25);
    turn(b, "writer", 1);
    ask(a, "q1");
    approval(b, "k1");
    approval(b, "k2");
    const failing = tell("t2", "reviewer");
    store.fail(failing.id, "boom");
    expect(summary("t1")).toMatchObject({
      costUsd: 0.25,
      lastAgent: "planner",
      activeAgents: ["planner"],
      needsYou: 1,
      failed: false,
    });
    expect(summary("t2")).toMatchObject({
      costUsd: 1,
      lastAgent: "writer",
      activeAgents: ["writer"],
      needsYou: 2,
      failed: true,
    });
  });
});

describe("GET /api/threads", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "thread-summary-"));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("returns the summary fields as JSON", async () => {
    const agentsDir = join(root, "agents");
    mkdirSync(join(agentsDir, "planner"), { recursive: true });
    writeFileSync(
      join(agentsDir, "planner", "agent.md"),
      "---\nmodel: default\n---\nPrompt.\n",
    );
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir,
      token: "test-token",
      port: 7777,
      ...prolog(agentsDir),
    });
    const msg = tell("t1", "planner");
    turn(msg, "planner", 0.5);
    ask(msg, "q1");
    const res = await app.request("http://127.0.0.1:7777/api/threads", {
      headers: { authorization: "Bearer test-token" },
    });
    expect(res.status).toBe(200);
    const [thread] = (await res.json()) as Record<string, unknown>[];
    expect(thread).toMatchObject({
      id: "t1",
      costUsd: 0.5,
      lastAgent: "planner",
      activeAgents: ["planner"],
      needsYou: 1,
      failed: false,
    });
    expect("workflow" in (thread ?? {})).toBe(false);
  });
});
