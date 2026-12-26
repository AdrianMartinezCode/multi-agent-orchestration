import { describe, expect, it } from "vitest";
import {
  initialState,
  LOG_LIMIT,
  reducer,
  type UiState,
} from "../src/model.ts";
import type {
  Envelope,
  LiveEvent,
  LiveEventBody,
  LogRow,
} from "../src/wire.ts";

// A tool call seen live and the same call read from the store are one row.

const msg: Envelope = {
  id: "m1",
  thread: "t1",
  from: "human",
  to: "planner",
  kind: "tell",
  body: "hi",
  hops: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
};
const message: LogRow = {
  type: "message",
  at: msg.createdAt,
  message: { ...msg, status: "done", attempts: 1 },
};
const at = (s: number) => `2026-12-01T10:00:0${s}.000Z`;
type Args = Record<string, unknown>;
const stored = (s: number, action: string, args: Args): LogRow => ({
  type: "audit",
  at: at(s),
  entry: {
    agent: "planner",
    action,
    args,
    decision: "allow",
    rule: "r/1",
    messageId: "m1",
  },
});
const ev = (e: LiveEventBody) => ({
  type: "event" as const,
  event: { ...e, at: at(9) } as LiveEvent,
});
/** The live result of a call, with what the store audited for it. */
const result = (name: string, args: Args, audit: Args) =>
  ev({
    type: "tool_result",
    agent: "planner",
    messageId: "m1",
    call: { id: "c", name, args },
    result: "ok",
    decision: { decision: "allow", rule: "r/1" },
    audit: { action: name, args: audit },
  });
const run = (state: UiState, ...actions: Parameters<typeof reducer>[1][]) =>
  actions.reduce(reducer, state);
const audits = (s: UiState) => s.rows.filter((r) => r.type === "audit");

describe("thread rows", () => {
  it("shows a call seen live once after its thread is read again, keeping both equal calls", () => {
    const recall = { query: "style" };
    const other = { query: "tests" };
    const asked = { question: "which?" };
    const askAudit = { question: "which?", options: [], multiple: false };
    const note = { note: "Short", topic: "style" };
    const noteAudit = { topic: "style", note: "Short" };
    const read = [
      stored(1, "recall", other),
      stored(2, "ask_human", askAudit),
      stored(3, "remember", noteAudit),
      stored(4, "recall", recall),
      stored(5, "recall", recall),
    ];
    const s = run(
      initialState,
      ev({ type: "turn_started", agent: "planner", message: msg }),
      result("recall", other, other),
      result("ask_human", asked, askAudit),
      result("remember", note, noteAudit),
      result("recall", recall, recall),
      result("recall", recall, recall),
      { type: "threadRows", thread: "t1", rows: [message, ...read] },
    );
    expect(audits(s)).toEqual(read);
  });

  it("pairs equal calls from the newest end when a cut log holds only the newer", () => {
    const older = stored(1, "recall", { query: "style" });
    const newer = stored(2, "recall", { query: "style" });
    const filler: LogRow[] = Array.from({ length: LOG_LIMIT - 1 }, (_, i) => ({
      type: "message",
      at: msg.createdAt,
      message: {
        ...msg,
        id: `x${i}`,
        thread: "t2",
        status: "done",
        attempts: 1,
      },
    }));
    const s = run(
      initialState,
      { type: "select", thread: "t1" },
      { type: "threadRows", thread: "t1", rows: [message, older, newer] },
      { type: "log", rows: [...filler, newer] },
    );
    expect(audits(s).map((r) => r.at)).toEqual([older.at, newer.at]);
  });
});
