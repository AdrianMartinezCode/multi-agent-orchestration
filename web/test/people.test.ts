import { describe, expect, it } from "vitest";
import { initialState, type UiState } from "../src/model.ts";
import { threadPeople, threadTotal } from "../src/people.ts";
import type {
  AgentCard,
  InstanceMetrics,
  StoredMessage,
  TeamView,
  ThreadSummary,
} from "../src/wire.ts";

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const ui: TeamView = {
  id: "ui",
  name: "UI quality",
  description: "",
  lead: "ui-lead",
  members: ["ui-lead", "ui-designer"],
  workflows: [],
};

const msg = (
  id: string,
  from: string,
  to: string,
  extra: Partial<StoredMessage> = {},
): StoredMessage => ({
  id,
  thread: "t1",
  from,
  to,
  kind: "tell",
  body: id,
  hops: 0,
  createdAt: `2026-12-01T10:00:0${id.length}.000Z`,
  status: "done",
  attempts: 1,
  ...extra,
});

const stateWith = (
  messages: StoredMessage[],
  extra: Partial<UiState> = {},
): UiState => ({
  ...initialState,
  teams: [ui],
  agents: [card("ui-lead"), card("ui-designer"), card("builder"), card("ops")],
  rows: messages.map((message) => ({
    type: "message",
    at: message.createdAt,
    message,
  })),
  selected: "t1",
  ...extra,
});

const summary = (extra: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: "t1",
  root: "human",
  title: "Redesign",
  messages: 3,
  lastAt: "2026-12-01T10:00:09.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  ...extra,
});

const usage = (agent: string, extra: Partial<InstanceMetrics> = {}) => ({
  agent,
  turns: 1,
  measured: 1,
  inputTokens: 10,
  cachedTokens: 20,
  outputTokens: 5,
  durationMs: 1000,
  ...extra,
});

describe("threadPeople (design step 6, check 18)", () => {
  const messages = [
    msg("a", "human", "ui-lead"),
    msg("bb", "ui-lead", "ui-designer"),
  ];

  it("lists only the agents that took part in this thread", () => {
    const people = threadPeople(stateWith(messages), "t1", summary(), null);
    expect(people.map((p) => p.id)).toEqual(["ui-lead", "ui-designer"]);
  });

  it("adds an agent that is running in the thread but has no message yet", () => {
    const people = threadPeople(
      stateWith(messages),
      "t1",
      summary({ activeAgents: ["builder"] }),
      null,
    );
    expect(people.map((p) => p.id)).toEqual([
      "ui-lead",
      "ui-designer",
      "builder",
    ]);
  });

  it("names each agent's team and marks the lead", () => {
    const people = threadPeople(stateWith(messages), "t1", summary(), null);
    expect(people[0]).toMatchObject({
      id: "ui-lead",
      team: "UI quality",
      lead: true,
    });
    expect(people[1]).toMatchObject({ team: "UI quality", lead: false });
  });

  it("has no team for an agent in none", () => {
    const state = stateWith([msg("a", "human", "ops")]);
    const [ops] = threadPeople(state, "t1", summary(), null);
    expect(ops?.team).toBeUndefined();
    expect(ops?.lead).toBe(false);
  });

  it("reads each agent's cost in this thread from its metrics", () => {
    const people = threadPeople(stateWith(messages), "t1", summary(), [
      usage("ui-lead", { costUsd: 1.5, turns: 4 }),
    ]);
    expect(people[0]).toMatchObject({ costUsd: 1.5, turns: 4 });
    expect(people[1]?.costUsd).toBeUndefined();
  });

  it("says an agent waits on you, with its state word", () => {
    const state = stateWith(messages, {
      questions: [
        {
          id: "q1",
          agent: "ui-lead",
          thread: "t1",
          messageId: "m",
          question: "Which?",
          options: [],
          multiple: false,
          status: "pending",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    });
    const [lead, designer] = threadPeople(state, "t1", summary(), null);
    expect(lead).toMatchObject({
      state: "waiting",
      note: { text: "waiting on you", tone: "warn" },
    });
    expect(designer?.note).toBeUndefined();
  });

  it("says an agent's last turn failed when a message to it failed in this thread", () => {
    const state = stateWith([
      msg("a", "human", "ui-lead"),
      msg("bb", "ui-lead", "ui-designer", {
        status: "failed",
        lastError: "model said no",
      }),
    ]);
    const designer = threadPeople(state, "t1", summary(), null).find(
      (p) => p.id === "ui-designer",
    );
    expect(designer?.note).toEqual({ text: "last turn failed", tone: "bad" });
  });

  it("does not call a turn the human stopped a failure", () => {
    const state = stateWith([
      msg("a", "human", "ui-lead", {
        status: "failed",
        lastError: "cancelled by the human",
      }),
    ]);
    const [lead] = threadPeople(state, "t1", summary(), null);
    expect(lead?.note).toBeUndefined();
  });

  it("is empty for a new thread", () => {
    expect(threadPeople(stateWith([]), "t1", undefined, null)).toEqual([]);
  });
});

describe("threadTotal (design step 6)", () => {
  it("adds up turns and tokens over the agents, and reads cost and budget from the summary", () => {
    const total = threadTotal(
      stateWith([msg("a", "human", "ui-lead")]),
      "t1",
      summary({ costUsd: 1.84, budgetUsd: 4 }),
      [
        usage("ui-lead", { turns: 3, inputTokens: 100, outputTokens: 7 }),
        usage("ui-designer", { turns: 2, cachedTokens: 50 }),
      ],
    );
    expect(total).toEqual({
      costUsd: 1.84,
      budgetUsd: 4,
      turns: 5,
      failed: 0,
      tokens: { input: 110, cached: 70, output: 12 },
    });
  });

  it("counts failed messages in this thread, not the human's cancels or other threads", () => {
    const state = stateWith([
      msg("a", "human", "ui-lead", { status: "failed", lastError: "boom" }),
      msg("bb", "human", "ui-lead", {
        status: "failed",
        lastError: "cancelled by the human",
      }),
      msg("ccc", "human", "ui-lead", {
        status: "failed",
        lastError: "boom",
        thread: "t2",
      }),
    ]);
    expect(threadTotal(state, "t1", summary(), null).failed).toBe(1);
  });

  it("has no cost without the summary, and zero turns before the metrics load", () => {
    const total = threadTotal(stateWith([]), "t1", undefined, null);
    expect(total.costUsd).toBeUndefined();
    expect(total.budgetUsd).toBeUndefined();
    expect(total.turns).toBe(0);
    expect(total.tokens).toEqual({ input: 0, cached: 0, output: 0 });
  });
});
