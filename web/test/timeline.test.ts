import { describe, expect, it } from "vitest";
import { initialState, type UiState } from "../src/model.ts";
import { timelineLanes } from "../src/timeline.ts";

const t0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (s: number) => new Date(t0 + s * 1000).toISOString();

const turnRow = (agent: string, endS: number, durS: number, id: string) =>
  ({
    type: "turn" as const,
    at: iso(endS),
    turn: {
      agent,
      messageId: id,
      outputText: "x",
      toolCalls: [],
      metrics: { durationMs: durS * 1000 },
    },
  }) as unknown as UiState["rows"][number];

const msg = (id: string, thread: string) =>
  ({
    type: "message" as const,
    at: iso(0),
    message: { id, thread, from: "human", to: "lead" },
  }) as unknown as UiState["rows"][number];

describe("timelineLanes", () => {
  it("is empty before the first turn", () => {
    expect(timelineLanes(initialState, "t1", t0)).toEqual({
      lanes: [],
      from: 0,
      to: 0,
    });
  });

  it("makes one lane per agent with a bar per turn of the thread", () => {
    const state: UiState = {
      ...initialState,
      rows: [
        msg("m1", "t1"),
        msg("m2", "t2"),
        turnRow("lead", 10, 4, "m1"),
        turnRow("researcher", 30, 10, "m1"),
        turnRow("lead", 50, 5, "m2"),
      ],
      threadOf: { m1: "t1", m2: "t2" },
    };
    const tl = timelineLanes(state, "t1", t0 + 60_000);
    expect(tl.lanes.map((l) => l.agent)).toEqual(["lead", "researcher"]);
    expect(tl.lanes[0]?.bars).toEqual([{ start: t0 + 6000, end: t0 + 10_000 }]);
    expect(tl.from).toBe(t0 + 6000);
    expect(tl.to).toBeGreaterThanOrEqual(t0 + 30_000);
  });

  it("marks a pending question as a waiting gap up to now", () => {
    const state: UiState = {
      ...initialState,
      rows: [msg("m1", "t1"), turnRow("lead", 10, 4, "m1")],
      threadOf: { m1: "t1" },
      questions: [
        {
          id: "q",
          agent: "lead",
          thread: "t1",
          messageId: "m1",
          question: "?",
          options: [],
          multiple: false,
          status: "pending",
          createdAt: iso(10),
        },
      ],
    };
    const tl = timelineLanes(state, "t1", t0 + 40_000);
    expect(tl.lanes[0]?.waits).toEqual([
      { start: t0 + 10_000, end: t0 + 40_000 },
    ]);
    expect(tl.to).toBe(t0 + 40_000);
  });
});
