// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TaskState } from "../src/components/TaskTree.tsx";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { Status } from "../src/components/ui.tsx";
import { initialState } from "../src/model.ts";
import type { Question, ThreadSummary } from "../src/wire.ts";

afterEach(cleanup);

const thread = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: "t1",
  root: "human",
  title: "Build it",
  messages: 2,
  lastAt: "2026-12-01T10:00:00.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  ...over,
});

const question = {
  id: "q1",
  agent: "lead",
  thread: "t1",
  messageId: "m1",
  question: "Build it now?",
  options: [],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
} as Question;

const list = (state = initialState, threads = [thread()]) => (
  <ThreadList
    state={state}
    threads={threads}
    selected={null}
    onSelect={() => {}}
  />
);

describe("state tones on the page", () => {
  it("shows a task that needs input in the accent tone", () => {
    const { container } = render(<TaskState state="input-required" />);
    expect(container.querySelector(".task-state.tone-accent")).toBeTruthy();
  });

  it("shows a working task in the warn tone", () => {
    const { container } = render(<TaskState state="working" />);
    expect(container.querySelector(".task-state.tone-warn")).toBeTruthy();
  });

  it("shows a thinking agent in the warn tone", () => {
    const { container } = render(<Status state="thinking" />);
    expect(container.querySelector(".status.tone-warn")).toBeTruthy();
  });

  it("shows a waiting agent in the accent tone", () => {
    const { container } = render(<Status state="waiting" />);
    expect(container.querySelector(".status.tone-accent")).toBeTruthy();
  });

  it("marks a running thread as thinking, in the warn tone", () => {
    const { container } = render(list(initialState, [thread({ active: 1 })]));
    const dot = container.querySelector(".thread-item .dot");
    expect(dot?.classList.contains("tone-warn")).toBe(true);
    expect(container.querySelector(".who")?.textContent).toContain("working");
  });

  it("marks a thread that needs you in the accent tone", () => {
    const { container } = render(
      list({ ...initialState, questions: [question] }),
    );
    expect(screen.getByText("Question")).toBeTruthy();
    expect(
      container
        .querySelector(".mark.waiting")
        ?.classList.contains("tone-accent"),
    ).toBe(true);
  });
});
