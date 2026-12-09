import { describe, expect, it } from "vitest";
import { agentState, initialState, type UiState } from "../src/model.ts";
import type { AgentCard } from "../src/wire.ts";

const at = "2026-12-01T10:00:00.000Z";
const agent = (over: Partial<AgentCard> = {}): AgentCard =>
  ({
    id: "researcher",
    name: "researcher",
    state: "idle",
    running: 0,
    pending: 0,
    queued: 0,
    ...over,
  }) as AgentCard;

const failure = (status: string, error?: string) =>
  ({
    type: "failure",
    at,
    agent: "researcher",
    messageId: "m1",
    status,
    ...(error && { error }),
  }) as const;

const withRows = (rows: UiState["rows"]): UiState => ({
  ...initialState,
  rows,
});

describe("agentState: one word for the roster, the Flow row and the card", () => {
  it("says retrying, not error or idle, while a released turn waits to run again", () => {
    const state = withRows([failure("released", "boom")]);
    expect(agentState(state, agent({ state: "error" }))).toBe("retrying");
    expect(agentState(state, agent({ state: "idle" }))).toBe("retrying");
  });

  it("says thinking while the retry runs", () => {
    const state = withRows([failure("released", "boom")]);
    expect(agentState(state, agent({ state: "thinking" }))).toBe("thinking");
  });

  it("says cancelled for a turn the human stopped", () => {
    const state = withRows([failure("cancelled")]);
    expect(agentState(state, agent({ state: "error" }))).toBe("cancelled");
    const byText = withRows([failure("failed", "cancelled by the human")]);
    expect(agentState(byText, agent({ state: "error" }))).toBe("cancelled");
  });

  it("says cancelled after a reload, from the stopped message", () => {
    const state = withRows([
      {
        type: "message",
        at,
        message: {
          id: "m1",
          thread: "t1",
          from: "human",
          to: "researcher",
          body: "go",
          status: "failed",
          attempts: 1,
          lastError: "cancelled by the human",
          createdAt: at,
        },
      } as UiState["rows"][number],
    ]);
    expect(agentState(state, agent({ state: "error" }))).toBe("cancelled");
  });

  it("keeps a final failure as error, and broken agents as broken", () => {
    const state = withRows([failure("failed", "bad key")]);
    expect(agentState(state, agent({ state: "error" }))).toBe("error");
    expect(agentState(state, agent({ error: "bad agent.md" }))).toBe("broken");
  });

  it("leaves idle and waiting as they were", () => {
    expect(agentState(initialState, agent())).toBe("idle");
    expect(
      agentState(
        { ...initialState, approvals: [{ agent: "researcher" } as never] },
        agent(),
      ),
    ).toBe("waiting");
  });
});
