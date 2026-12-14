// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailedMessage } from "../src/components/FailedMessage.tsx";
import {
  agentState,
  initialState,
  type Row,
  reducer,
  type UiState,
} from "../src/model.ts";
import { threadMarks } from "../src/thread.ts";
import type { AgentCard, LiveEvent, StoredMessage } from "../src/wire.ts";

afterEach(cleanup);

const architect: AgentCard = {
  id: "architect",
  state: "idle",
  pending: 0,
  queued: 0,
};
const envelope = {
  id: "m1",
  thread: "t1",
  from: "human",
  to: "architect",
  kind: "tell",
  body: "go",
  hops: 1,
  createdAt: "2026-12-01T10:00:00.000Z",
};
const live = (e: object, n = 1) =>
  ({ at: `2026-12-01T10:00:0${n}.000Z`, ...e }) as LiveEvent;

const queued = (): UiState =>
  reducer(
    { ...initialState, agents: [architect] },
    {
      type: "event",
      event: live({ type: "message_queued", message: envelope }),
    },
  );

/** One turn of m1 that ends released. */
const release = (state: UiState, error: string, n = 1): UiState =>
  [
    live({ type: "turn_started", agent: "architect", message: envelope }, n),
    live(
      {
        type: "turn_finished",
        agent: "architect",
        messageId: "m1",
        status: "released",
        error,
      },
      n,
    ),
  ].reduce((s, event) => reducer(s, { type: "event", event }), state);

const messageRow = (state: UiState): StoredMessage => {
  const row = state.rows.find(
    (r): r is Extract<Row, { type: "message" }> =>
      r.type === "message" && r.message.id === "m1",
  );
  if (!row) throw new Error("no message row");
  return row.message;
};
const releasedRows = (state: UiState) =>
  state.rows.filter((r) => r.type === "failure" && r.status === "released");

const afterThree = () =>
  ["a", "b", "overloaded"].reduce(
    (s, error, i) => release(s, error, i + 1),
    queued(),
  );

describe("the final failure, seen live", () => {
  it("fails the message row on the third release, not before, as a reload would show it", () => {
    let state = queued();
    for (const n of [1, 2]) {
      state = release(state, "overloaded", n);
      expect(messageRow(state).status).toBe("queued");
      expect(threadMarks(state, { id: "t1", active: 0 }).retrying).toBe(true);
    }
    const m = messageRow(afterThree());
    expect(m.status).toBe("failed");
    expect(m.lastError).toBe("overloaded");
    expect(m.attempts).toBe(3);
    expect(m.attemptErrors).toEqual(["a", "b", "overloaded"]);
  });

  it("leaves no live released rows for the failed message", () => {
    expect(releasedRows(afterThree())).toEqual([]);
  });

  it("marks the thread failed, not retrying, and the agent error, not retrying", () => {
    const state = afterThree();
    const marks = threadMarks(state, { id: "t1", active: 0 });
    expect(marks.failed).toBe("failed");
    expect(marks.retrying).toBe(false);
    expect(agentState(state, architect, "t1")).toBe("error");
  });

  it("fails on one released event a message loaded with 2 attempts used", () => {
    const stored = {
      ...envelope,
      status: "queued",
      attempts: 2,
      attemptErrors: ["a", "b"],
    } as StoredMessage;
    const loaded = reducer(
      { ...initialState, agents: [architect] },
      {
        type: "loaded",
        agents: [architect],
        teams: [],
        rows: [{ type: "message", at: stored.createdAt, message: stored }],
        approvals: [],
        questions: [],
      },
    );
    const state = release(loaded, "c");
    expect(messageRow(state).status).toBe("failed");
    expect(messageRow(state).lastError).toBe("c");
    expect(releasedRows(state)).toEqual([]);
  });

  it("draws the failure card with the three reasons and a Retry button", () => {
    const state = afterThree();
    render(
      <FailedMessage m={messageRow(state)} state={state} onRetry={vi.fn()} />,
    );
    const list = screen.getByRole("list", { name: "Attempts" });
    expect(list.textContent).toContain("1 · a");
    expect(list.textContent).toContain("2 · b");
    expect(list.textContent).toContain("3 · overloaded");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
