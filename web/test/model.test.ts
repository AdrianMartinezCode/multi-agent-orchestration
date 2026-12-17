import { describe, expect, it } from "vitest";
import {
  initialState,
  reducer,
  rowThread,
  runningTurns,
  threads,
  type UiState,
} from "../src/model.ts";
import { rowView } from "../src/rows.ts";
import type {
  AgentCard,
  Approval,
  Envelope,
  LiveEvent,
  LiveEventBody,
} from "../src/wire.ts";

const msg = (over: Partial<Envelope> = {}): Envelope => ({
  id: "m1",
  thread: "t1",
  from: "human",
  to: "planner",
  kind: "tell",
  body: "hi",
  hops: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});
const agent: AgentCard = {
  id: "planner",
  state: "idle",
  pending: 0,
  queued: 0,
  canMessage: [],
  reaches: [],
};
const approval: Approval = {
  id: "a1",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  action: "tool:Bash",
  args: { command: "ls" },
  key: "k",
  rule: "tainted_thread/1",
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
};
const at = "2026-12-01T10:00:01.000Z";
const ev = (e: LiveEventBody) => ({
  type: "event" as const,
  event: { ...e, at } as LiveEvent,
});
const run = (state: UiState, ...actions: Parameters<typeof reducer>[1][]) =>
  actions.reduce(reducer, state);

describe("reducer", () => {
  it("loads the log and selects the most recent thread", () => {
    const s = run(initialState, {
      type: "loaded",
      questions: [],
      agents: [agent],
      teams: [],
      approvals: [],
      rows: [
        {
          type: "message",
          at: "2026-12-01T09:00:00.000Z",
          message: { ...msg({ thread: "old" }), status: "done", attempts: 1 },
        },
        {
          type: "message",
          at: "2026-12-01T10:00:00.000Z",
          message: { ...msg(), status: "done", attempts: 1 },
        },
      ],
    });
    expect(s.selected).toBe("t1");
    expect(threads(s).map((t) => t.id)).toEqual(["t1", "old"]);
  });

  it("follows a turn from live events: thinking, a denied tool, output, idle", () => {
    const s = run(
      { ...initialState, agents: [agent] },
      ev({ type: "message_queued", message: msg() }),
      ev({ type: "turn_started", agent: "planner", message: msg() }),
      ev({
        type: "tool_result",
        agent: "planner",
        messageId: "m1",
        call: {
          id: "c1",
          name: "send_message",
          args: { to: "coder", body: "x" },
        },
        result: "denied by can_message",
        decision: { decision: "deny", rule: "can_message/2" },
      }),
    );
    expect(s.selected).toBe("t1");
    expect(s.agents[0]?.state).toBe("thinking");
    expect(s.thinking.m1?.to).toBe("planner");
    const done = run(
      s,
      ev({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "done",
        output: "Done.",
      }),
    );
    expect(done.agents[0]?.state).toBe("idle");
    expect(done.thinking).toEqual({});
    const views = done.rows
      .filter((r) => rowThread(done, r) === "t1")
      .map(rowView);
    expect(views.map((v) => v?.kind)).toEqual(["human", "denied", "output"]);
    expect(views[1]?.head.join("")).toBe(
      "planner ✗ message coder, denied by can_message",
    );
  });

  it("follows two turns of one agent in two threads (ADR 0050)", () => {
    const m2 = msg({ id: "m2", thread: "t2" });
    const s = run(
      { ...initialState, agents: [agent] },
      ev({ type: "message_queued", message: msg() }),
      ev({ type: "message_queued", message: m2 }),
      ev({ type: "turn_started", agent: "planner", message: msg() }),
      ev({ type: "turn_started", agent: "planner", message: m2 }),
      ev({
        type: "tool_result",
        agent: "planner",
        messageId: "m2",
        call: { id: "c1", name: "send_message", args: { to: "coder" } },
        result: "denied by can_message",
        decision: { decision: "deny", rule: "can_message/2" },
      }),
    );
    const denied = s.rows.find((r) => r.type === "audit");
    expect(denied && rowThread(s, denied)).toBe("t2");
    expect(runningTurns(s, s.agents[0] as AgentCard)).toBe(2);
    const one = run(
      s,
      ev({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "done",
      }),
    );
    expect(one.agents[0]?.state).toBe("thinking");
    expect(runningTurns(one, one.agents[0] as AgentCard)).toBe(1);
    const both = run(
      one,
      ev({
        type: "turn_finished",
        agent: "planner",
        messageId: "m2",
        status: "done",
      }),
    );
    expect(both.agents[0]?.state).toBe("idle");
  });

  it("keeps a row for a done turn with no reply, so the chat does not end on nothing", () => {
    const s = run(
      initialState,
      ev({ type: "turn_started", agent: "planner", message: msg() }),
      ev({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "done",
      }),
    );
    const turn = s.rows.find((r) => r.type === "turn");
    expect(turn?.type === "turn" && turn.turn.outputText).toBe("");
  });

  it("leaves allowed native sends out, as the store does", () => {
    const s = run(
      initialState,
      ev({ type: "turn_started", agent: "planner", message: msg() }),
      ev({
        type: "tool_result",
        agent: "planner",
        messageId: "m1",
        call: { id: "c1", name: "send_message", args: { to: "writer" } },
        result: "sent",
        decision: { decision: "allow", rule: "can_message/2" },
      }),
    );
    expect(s.rows).toEqual([]);
  });

  it("adds and removes approvals once", () => {
    const s = run(
      initialState,
      ev({ type: "approval_requested", approval }),
      ev({ type: "approval_requested", approval }),
    );
    expect(s.approvals).toHaveLength(1);
    expect(
      run(s, ev({ type: "approval_decided", approval })).approvals,
    ).toEqual([]);
    expect(run(s, { type: "decided", id: "a1" }).approvals).toEqual([]);
  });

  it("records a failed turn", () => {
    const s = run(
      { ...initialState, agents: [agent], threadOf: { m1: "t1" } },
      ev({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "released",
        error: "boom",
      }),
    );
    expect(s.agents[0]?.state).toBe("error");
    expect(rowView(s.rows[0] as never)?.head.join("")).toBe(
      "planner is retrying (1 of 3): boom",
    );
  });
  it("shows an allowed subagent call as the agent using a subagent", () => {
    const audit = (decision: "allow" | "deny") => ({
      type: "audit" as const,
      at: "2026-12-01T10:00:00.000Z",
      entry: {
        id: 1,
        agent: "coder",
        action: "tool:Agent",
        args: { subagent_type: "Explore", description: "Find the bug" },
        decision,
        rule: "subagent_allowed/1",
        messageId: "m1",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    });
    expect(rowView(audit("allow") as never)?.head.join("")).toBe(
      "coder used subagent Explore  Find the bug",
    );
    expect(rowView(audit("deny") as never)?.head.join("")).toBe(
      "coder ✗ Agent Explore Find the bug, denied by subagent_allowed",
    );
  });
});
