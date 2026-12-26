import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import {
  type AgentRun,
  type LiveEvent,
  runState,
  stateAfter,
} from "../src/core/domain/events.ts";
import { crashOnNextCommit, Harness, send, text, toolCall } from "./harness.ts";

let h: Harness;
let bus: EventBus;
let events: LiveEvent[];

beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
});

afterEach(() => h.cleanup());

/** `type` or `type:agent` for each event, to compare order compactly. */
const trace = () =>
  events.map((e) => ("agent" in e ? `${e.type}:${e.agent}` : e.type));

describe("live events", () => {
  it("reports a planner → writer → planner chain step by step", async () => {
    const { runner } = h.setup(
      {
        planner: [
          [send("writer", "draft")],
          [text("delegated")],
          [text("Final: done")],
        ],
        writer: [[send("planner", "the draft")], [text("sent")]],
      },
      { events: bus },
    );
    h.fromHuman("planner", "write");
    await runner.runUntilIdle();

    expect(trace()).toEqual([
      "turn_started:planner",
      "model_call:planner",
      "tool_result:planner",
      "model_call:planner",
      "message_queued",
      "turn_finished:planner",
      "turn_started:writer",
      "model_call:writer",
      "tool_result:writer",
      "model_call:writer",
      "message_queued",
      "turn_finished:writer",
      "turn_started:planner",
      "model_call:planner",
      "turn_finished:planner",
    ]);
    expect(events[2]).toMatchObject({
      result: "sent to writer",
      decision: { decision: "allow", rule: "can_message/2" },
    });
    expect(events[4]).toMatchObject({
      message: { from: "planner", to: "writer", body: "draft" },
    });
    expect(events.at(-1)).toMatchObject({
      status: "done",
      output: "Final: done",
    });
    expect(events.every((e) => !Number.isNaN(Date.parse(e.at)))).toBe(true);
  });

  it("announces no message when the commit fails", async () => {
    const { runner } = h.setup(
      { planner: [[send("writer", "draft")], [text("ok")]] },
      { store: crashOnNextCommit(h.store), events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();

    expect(trace()).not.toContain("message_queued");
    expect(events.at(-1)).toMatchObject({
      type: "turn_finished",
      status: "released",
      error: "crash before commit",
    });
  });

  it("reports a denied send with its rule", async () => {
    const { runner } = h.setup(
      { planner: [[send("writer", "draft")], [text("cannot")]] },
      { plannerCanMessage: [], events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();

    expect(events.find((e) => e.type === "tool_result")).toMatchObject({
      result: "denied by can_message",
      decision: { decision: "deny", rule: "can_message/2" },
    });
  });

  it("reports a tool call with the action and args of its audit row", async () => {
    const { runner } = h.setup(
      {
        planner: [
          [toolCall("ask_human", { question: "which?" })],
          [text("asked")],
        ],
      },
      { events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();

    const [row] = h.store
      .log()
      .flatMap((r) => (r.type === "audit" ? [r.entry] : []));
    expect(row?.action).toBe("ask_human");
    expect(events.find((e) => e.type === "tool_result")).toHaveProperty(
      "audit",
      { action: row?.action, args: row?.args },
    );
  });

  it("reports a malformed tool call without a gate decision", async () => {
    const { runner } = h.setup(
      {
        planner: [[toolCall("send_message", { to: "writer" })], [text("oops")]],
      },
      { events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();

    const result = events.find((e) => e.type === "tool_result");
    expect(result).toMatchObject({ result: expect.stringMatching(/^error: /) });
    expect(result).not.toHaveProperty("decision");
  });

  it("reports a message to an unknown agent as a failed turn", async () => {
    const { runner } = h.setup({}, { events: bus });
    h.fromHuman("ghost", "hi");
    await runner.runOnce();
    expect(events).toMatchObject([
      { type: "turn_finished", agent: "ghost", status: "failed" },
    ]);
  });

  it("keeps a turn running when a subscriber throws", async () => {
    bus.subscribe(() => {
      throw new Error("closed stream");
    });
    const { runner, outcomes } = h.setup(
      { planner: [[text("hi")]] },
      { events: bus },
    );
    h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(outcomes[0]?.status).toBe("done");
    expect(trace()).toContain("turn_finished:planner");
  });
});

describe("EventBus", () => {
  it("unsubscribes", () => {
    const b = new EventBus();
    const seen: LiveEvent[] = [];
    const off = b.subscribe((e) => seen.push(e));
    expect(b.size).toBe(1);
    off();
    b.emit({ type: "model_call", agent: "a", messageId: "m", round: 1 });
    expect(seen).toEqual([]);
    expect(b.size).toBe(0);
  });
});

describe("stateAfter", () => {
  const at = new Date().toISOString();
  const finished = (status: "done" | "released" | "failed") =>
    stateAfter({
      type: "turn_finished",
      agent: "a",
      messageId: "m",
      status,
      at,
    });

  it("maps turn events to agent states", () => {
    expect(
      stateAfter({
        type: "model_call",
        agent: "a",
        messageId: "m",
        round: 1,
        at,
      }),
    ).toBeNull();
    expect(runState(finished("done")?.run)).toBe("idle");
    expect(runState(finished("released")?.run)).toBe("error");
    expect(runState(finished("failed")?.run)).toBe("error");
  });

  it("counts running turns: thinking until the last one finishes (ADR 0050)", () => {
    const started = (before?: AgentRun) =>
      stateAfter(
        {
          type: "turn_started",
          agent: "a",
          message: {
            id: "m",
            thread: "t",
            from: "human",
            to: "a",
            kind: "tell",
            body: "x",
            hops: 0,
            createdAt: at,
          },
          at,
        },
        before,
      )?.run;
    const done = (before?: AgentRun) =>
      stateAfter(
        {
          type: "turn_finished",
          agent: "a",
          messageId: "m",
          status: "done",
          at,
        },
        before,
      )?.run;
    const two = started(started());
    expect(two).toEqual({ last: "idle", running: 2 });
    expect(runState(two)).toBe("thinking");
    expect(runState(done(two))).toBe("thinking");
    expect(runState(done(done(two)))).toBe("idle");
    expect(runState(undefined)).toBe("idle");
  });
});
