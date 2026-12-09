// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { initialState, type Row, type UiState } from "../src/model.ts";
import { threadMarks } from "../src/thread.ts";
import type { StoredMessage, ThreadSummary } from "../src/wire.ts";

afterEach(cleanup);

const summary: ThreadSummary = {
  id: "t1",
  root: "human",
  title: "Build it",
  messages: 1,
  lastAt: "2026-12-01T10:00:00.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
};

const message = (over: Partial<StoredMessage> = {}): Row => ({
  type: "message",
  at: "2026-12-01T10:00:00.000Z",
  message: {
    id: "m1",
    thread: "t1",
    from: "human",
    to: "architect",
    body: "go",
    status: "queued",
    attempts: 0,
    ...over,
  } as StoredMessage,
});

const failure = (status: string): Row => ({
  type: "failure",
  at: "2026-12-01T10:00:05.000Z",
  agent: "architect",
  messageId: "m1",
  status,
  error: "API overloaded (529)",
});

const withRows = (...rows: Row[]): UiState => ({
  ...initialState,
  rows,
  threadOf: { m1: "t1" },
});

describe("a retrying thread", () => {
  it("is marked retrying after a live released turn", () => {
    const state = withRows(message(), failure("released"));
    expect(threadMarks(state, summary).retrying).toBe(true);
  });

  it("is marked retrying after a reload: queued again with an attempt used", () => {
    const state = withRows(message({ attempts: 1 }));
    expect(threadMarks(state, summary).retrying).toBe(true);
  });

  it("is not retrying when the message was never tried, or has failed for good", () => {
    expect(threadMarks(withRows(message()), summary).retrying).toBe(false);
    const failed = withRows(message(), failure("released"), failure("failed"));
    expect(threadMarks(failed, summary).retrying).toBe(false);
  });

  it("is not retrying while a turn runs", () => {
    const state = withRows(message({ attempts: 1 }));
    expect(threadMarks(state, { ...summary, active: 1 }).retrying).toBe(false);
  });

  it("shows a retrying badge on the row", () => {
    const state = withRows(message({ attempts: 1 }));
    render(
      <ThreadList
        state={state}
        threads={[summary]}
        selected={null}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText("retrying").className).toContain("tone-warn");
  });
});
