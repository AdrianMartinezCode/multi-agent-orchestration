import { describe, expect, it } from "vitest";
import {
  agentState,
  initialState,
  reducer,
  type UiState,
} from "../src/model.ts";
import type { AgentCard, LiveEvent } from "../src/wire.ts";

const agent = {
  id: "a",
  state: "idle",
  pending: 0,
  queued: 0,
} as AgentCard;

const released: UiState = {
  ...initialState,
  agents: [agent],
  rows: [
    {
      type: "failure",
      at: "2026-12-01T10:00:00.000Z",
      agent: "a",
      messageId: "m1",
      status: "released",
      error: "API overloaded (529)",
    },
  ],
};

const finished = (output: string) =>
  ({
    type: "turn_finished",
    at: "2026-12-01T10:00:05.000Z",
    agent: "a",
    messageId: "m1",
    status: "done",
    output,
  }) as unknown as LiveEvent;

describe("a retry that succeeds", () => {
  it("reads retrying while the retry is pending", () => {
    expect(agentState(released, agent)).toBe("retrying");
  });

  it("stops reading retrying when the retried turn ends with no output", () => {
    const next = reducer(released, { type: "event", event: finished("") });
    expect(agentState(next, next.agents[0] as AgentCard)).toBe("idle");
  });

  it("stops reading retrying when the retried turn answers", () => {
    const next = reducer(released, { type: "event", event: finished("ok") });
    expect(agentState(next, next.agents[0] as AgentCard)).toBe("idle");
  });
});
