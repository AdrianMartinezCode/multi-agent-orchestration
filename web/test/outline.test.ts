import { describe, expect, it } from "vitest";
import { threadGraph } from "../../src/core/app/queries/graph.ts";
import type { Envelope } from "../../src/core/domain/types.ts";
import { initialState, type UiState } from "../src/model.ts";
import { flowOutline, type OutlineRow } from "../src/outline.ts";
import {
  failureText,
  lastRecipient,
  participants,
  plainTitle,
  threadMarks,
} from "../src/thread.ts";
import type { StoredMessage, ThreadGraph } from "../src/wire.ts";

let n = 0;
/** A message in t1; `cause` is the message whose turn sent it. */
const m = (from: string, to: string, cause?: Envelope): Envelope => {
  n += 1;
  return {
    id: `m${n}`,
    thread: "t1",
    from,
    to,
    kind: "tell",
    body: `${from}>${to}`,
    hops: 0,
    createdAt: `2026-12-01T10:00:${String(n).padStart(2, "0")}.000Z`,
    ...(cause && { cause: cause.id }),
  };
};

const graphOf = (messages: Envelope[]): ThreadGraph => {
  const g = threadGraph("t1", messages);
  if (!g) throw new Error("no graph");
  return { ...g, subagents: [] };
};

/** "agent@depth" per row, subagents as "~type@depth". */
const shape = (rows: OutlineRow[]) =>
  rows.map((r) =>
    r.kind === "agent" ? `${r.agent}@${r.depth}` : `~${r.type}@${r.depth}`,
  );

describe("flowOutline (ADR 0060)", () => {
  it("nests each subconversation under the one its first message came from", () => {
    const ask = m("human", "planner");
    const toResearch = m("planner", "researcher", ask);
    const toCoder = m("researcher", "coder", toResearch);
    const reply = m("coder", "researcher", toCoder);
    const toWriter = m("planner", "writer", ask);
    const rows = flowOutline(
      graphOf([ask, toResearch, toCoder, reply, toWriter]),
    );
    expect(shape(rows)).toEqual([
      "planner@0",
      "researcher@1",
      "coder@2",
      "writer@1",
    ]);
    const coder = rows.find((r) => r.kind === "agent" && r.agent === "coder");
    expect(coder).toMatchObject({
      from: "researcher",
      pair: { a: "researcher", b: "coder" },
      count: 2,
    });
  });

  it("shows an agent reached twice in both places, and puts subagents under its first row", () => {
    const ask = m("human", "planner");
    const toWriter = m("planner", "writer", ask);
    const toResearch = m("planner", "researcher", ask);
    const cross = m("researcher", "writer", toResearch);
    const graph = {
      ...graphOf([ask, toWriter, toResearch, cross]),
      subagents: [{ agent: "writer", type: "Explore", turns: 1, calls: 2 }],
    };
    expect(shape(flowOutline(graph))).toEqual([
      "planner@0",
      "writer@1",
      "~Explore@2",
      "researcher@1",
      "writer@2",
    ]);
  });

  it("keeps two agents the human wrote to as two top rows", () => {
    const a = m("human", "planner");
    const b = m("human", "coder");
    const c = m("coder", "researcher", b);
    expect(shape(flowOutline(graphOf([a, b, c])))).toEqual([
      "planner@0",
      "coder@0",
      "researcher@1",
    ]);
  });

  it("never loses a subconversation or subagent it cannot place", () => {
    const graph: ThreadGraph = {
      thread: "t1",
      root: "human",
      nodes: [],
      edges: [],
      subconversations: [
        {
          id: "a~b",
          a: "a",
          b: "b",
          opener: "a",
          parent: "b~c",
          count: 1,
          first: "",
          last: "",
        },
        {
          id: "b~c",
          a: "b",
          b: "c",
          opener: "b",
          parent: "a~b",
          count: 1,
          first: "",
          last: "",
        },
      ],
      subagents: [{ agent: "ghost", type: "Plan", turns: 1, calls: 0 }],
    };
    expect(shape(flowOutline(graph))).toEqual(["b@0", "c@0", "~Plan@0"]);
  });
});

const stored = (
  e: Envelope,
  extra: Partial<StoredMessage> = {},
): StoredMessage => ({ ...e, status: "done", attempts: 1, ...extra });

const stateWith = (messages: StoredMessage[]): UiState => ({
  ...initialState,
  rows: messages.map((message) => ({
    type: "message",
    at: message.createdAt,
    message,
  })),
});

describe("thread helpers (ADR 0060)", () => {
  it("lists the agents in a thread and whom the human last wrote to", () => {
    const a = m("human", "planner");
    const b = m("planner", "writer", a);
    const c = m("human", "writer");
    const state = stateWith([stored(a), stored(b), stored(c)]);
    expect(participants(state, "t1")).toEqual(["planner", "writer"]);
    expect(lastRecipient(state, "t1")).toBe("writer");
    expect(lastRecipient(state, null)).toBeUndefined();
  });

  it("marks a thread running, waiting for the human, failed or stopped", () => {
    const a = m("human", "planner");
    const failed = stateWith([
      stored(a, { status: "failed", lastError: "boom" }),
    ]);
    expect(threadMarks(failed, { id: "t1", active: 0 })).toEqual({
      running: false,
      retrying: false,
      needsYou: 0,
      failed: "failed",
    });
    const stopped = stateWith([
      stored(a, { status: "failed", lastError: "cancelled by the human" }),
    ]);
    expect(threadMarks(stopped, { id: "t1", active: 0 }).failed).toBe(
      "cancelled",
    );
    expect(threadMarks(failed, { id: "t1", active: 1 })).toMatchObject({
      running: true,
      failed: false,
    });
  });

  it("strips markdown from titles and says a cancel was the human's", () => {
    expect(plainTitle("Plan a **durable** `queue` [post](x)")).toBe(
      "Plan a durable queue post",
    );
    expect(plainTitle("Survey _monads_ for task t_38f2 in snake_case")).toBe(
      "Survey monads for task t_38f2 in snake_case",
    );
    expect(failureText("cancelled by the human")).toBe("cancelled by you");
    expect(failureText(undefined, "cancelled")).toBe("cancelled by you");
    expect(failureText("boom")).toBe("boom");
  });
});
