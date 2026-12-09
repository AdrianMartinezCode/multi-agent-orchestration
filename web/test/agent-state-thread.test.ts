import { describe, expect, it } from "vitest";
import {
  agentState,
  initialState,
  type Row,
  type UiState,
} from "../src/model.ts";
import type { AgentCard, Envelope } from "../src/wire.ts";

const architect = {
  id: "architect",
  state: "error",
  pending: 0,
  queued: 0,
} as AgentCard;

const failure = (messageId: string, status: string): Row => ({
  type: "failure",
  at: "2026-12-01T10:00:00.000Z",
  agent: "architect",
  messageId,
  status,
  error: "boom",
});

const turn = (messageId: string): Row => ({
  type: "turn",
  at: "2026-12-01T10:01:00.000Z",
  turn: { agent: "architect", messageId, outputText: "ok", toolCalls: [] },
});

// The architect failed in t-other, then answered in t-demo-plan.
const state: UiState = {
  ...initialState,
  agents: [architect],
  threadOf: { m1: "t-other", m2: "t-demo-plan" },
  rows: [failure("m1", "failed"), turn("m2")],
};

describe("an agent's state in one thread", () => {
  it("reads error overall, but only what happened in that thread inside it", () => {
    expect(agentState(state, architect)).toBe("error");
    expect(agentState(state, architect, "t-demo-plan")).toBe("idle");
    expect(agentState(state, architect, "t-other")).toBe("error");
  });

  it("reads idle in a thread where the agent did nothing", () => {
    expect(agentState(state, architect, "t-none")).toBe("idle");
  });

  it("reads thinking only in the thread where a turn runs", () => {
    const running = {
      ...state,
      agents: [{ ...architect, state: "thinking" as const }],
      thinking: {
        m3: { id: "m3", thread: "t-demo-plan", to: "architect" } as Envelope,
      },
    };
    const card = running.agents[0] as AgentCard;
    expect(agentState(running, card, "t-demo-plan")).toBe("thinking");
    expect(agentState(running, card, "t-other")).toBe("error");
  });

  it("reads waiting only in the thread of the question", () => {
    const asked = {
      ...state,
      questions: [
        { id: "q1", agent: "architect", thread: "t-other" },
      ] as UiState["questions"],
    };
    expect(agentState(asked, architect, "t-other")).toBe("waiting");
    expect(agentState(asked, architect, "t-demo-plan")).toBe("idle");
  });
});
