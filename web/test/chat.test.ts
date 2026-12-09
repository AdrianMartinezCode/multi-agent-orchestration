import { describe, expect, it } from "vitest";
import { mainChat } from "../src/chat.ts";
import { initialState, reducer } from "../src/model.ts";
import type { LogRow, StoredMessage } from "../src/wire.ts";

let n = 0;
const msg = (from: string, to: string): LogRow => {
  n += 1;
  const message: StoredMessage = {
    id: `m${n}`,
    thread: "t1",
    from,
    to,
    kind: "tell",
    body: `${from}>${to}`,
    hops: 0,
    createdAt: `2026-12-01T10:00:0${n}.000Z`,
    status: "done",
    attempts: 1,
  };
  return { type: "message", at: message.createdAt, message };
};
const output = (agent: string, messageId: string): LogRow => ({
  type: "turn",
  at: "2026-12-01T10:00:09.000Z",
  turn: { agent, messageId, outputText: `${agent} done`, toolCalls: [] },
});

describe("mainChat", () => {
  it("keeps the human's conversation; links agent messages that touch it; leaves the rest to the panel", () => {
    n = 0;
    const rows = [
      msg("human", "planner"), // m1
      msg("planner", "coder"), // m2
      msg("coder", "researcher"), // m3: between two agents the human did not write to
      msg("researcher", "coder"), // m4
      msg("coder", "planner"), // m5
      output("coder", "m2"),
      output("planner", "m5"),
    ];
    const state = reducer(initialState, {
      type: "loaded",
      questions: [],
      agents: [],
      teams: [],
      approvals: [],
      rows,
    });
    const items = mainChat(state).map((i) =>
      i.kind === "link"
        ? `link ${i.pair.a}>${i.pair.b}`
        : i.row.type === "message"
          ? `msg ${i.row.message.body}`
          : i.row.type === "turn"
            ? `out ${i.row.turn.agent}`
            : i.row.type,
    );
    expect(items).toEqual([
      "msg human>planner",
      "link planner>coder",
      "link coder>planner",
      "out planner",
    ]);
  });

  it("is empty with no thread selected", () => {
    expect(mainChat(initialState)).toEqual([]);
  });
  it("shows a task from an outside caller and the agent's answer (ADR 0066)", () => {
    n = 0;
    const state = reducer(initialState, {
      type: "loaded",
      questions: [],
      agents: [],
      teams: [],
      approvals: [],
      rows: [msg("external:term", "researcher"), output("researcher", "m1")],
    });
    expect(mainChat(state).map((i) => i.kind)).toEqual(["row", "row"]);
  });
});
