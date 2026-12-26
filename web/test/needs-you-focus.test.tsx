// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Drawer } from "../src/components/Drawer.tsx";
import { NeedsYou } from "../src/components/NeedsYou.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type { Approval, Question, Task } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: { task: vi.fn(async () => ({ events: [] })) },
}));

afterEach(cleanup);

const at = "2026-12-01T10:00:00.000Z";
const question = (id: string): Question => ({
  id,
  agent: "planner",
  thread: "t1",
  messageId: `m-${id}`,
  question: `Question ${id}?`,
  options: [],
  multiple: false,
  status: "pending",
  createdAt: at,
});
const approval = (id: string): Approval => ({
  id,
  agent: `agent-${id}`,
  thread: "t1",
  messageId: `m-${id}`,
  action: "tool:Bash",
  args: { command: "ls" },
  key: id,
  rule: "tainted_thread/1",
  status: "pending",
  createdAt: at,
});
const task = (agent: string): Task => ({
  id: `t_${agent}`,
  agent,
  requestedBy: "human",
  thread: `task:t_${agent}`,
  input: "do it",
  state: "input-required",
  costUsd: 0,
  createdAt: at,
  updatedAt: at,
});
const noop = () => {};
const view = (state: UiState) => (
  <NeedsYou
    state={state}
    onDecide={noop}
    onAnswer={noop}
    onAnswerTask={async () => {}}
    onSelect={noop}
    onOpenTask={noop}
  />
);
const inDrawer = (state: UiState) => (
  <Drawer title="Needs you (1)" label="Needs you" onClose={noop}>
    {view(state)}
  </Drawer>
);
const card = (name: string) => screen.getByRole("region", { name });
const questionBox = (i: number) => {
  const box = screen.getAllByRole("textbox")[i];
  if (!box) throw new Error(`no textbox ${i}`);
  return box;
};
const expectHeadingIn = (el: Element | null | undefined) => {
  expect(document.activeElement?.tagName).toBe("H4");
  expect(el?.contains(document.activeElement)).toBe(true);
};
const cardOf = (text: string) => screen.getByText(text).closest(".card");

describe("NeedsYou focus", () => {
  const three = {
    ...initialState,
    questions: [question("a"), question("b"), question("c")],
  };

  it("moves focus to the heading of the card that takes the removed one's place", () => {
    const { rerender } = render(view(three));
    questionBox(1).focus();
    rerender(view({ ...three, questions: [question("a"), question("c")] }));
    expectHeadingIn(cardOf("Question c?"));
  });

  it("moves focus to the new last card's heading when the last card goes", () => {
    const { rerender } = render(view(three));
    questionBox(2).focus();
    rerender(view({ ...three, questions: [question("a"), question("b")] }));
    expectHeadingIn(cardOf("Question b?"));
  });

  it("moves focus to the next approval's heading, not a button, after a decision", () => {
    const two = {
      ...initialState,
      approvals: [approval("x"), approval("y")],
    };
    const { rerender } = render(view(two));
    screen.getAllByRole("button", { name: "Approve" })[0]?.focus();
    rerender(view({ ...two, approvals: [approval("y")] }));
    expectHeadingIn(card("approval for agent-y"));
  });

  it("moves focus to the next task card's heading after a task is answered", () => {
    const two = { ...initialState, tasks: [task("alpha"), task("beta")] };
    const { rerender } = render(view(two));
    questionBox(0).focus();
    rerender(view({ ...two, tasks: [task("beta")] }));
    expectHeadingIn(card("question from beta's task"));
  });

  it("moves focus to the dialog's heading when nothing is left in a drawer", () => {
    const one = { ...initialState, questions: [question("a")] };
    const { rerender } = render(inDrawer(one));
    questionBox(0).focus();
    rerender(inDrawer(initialState));
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 2 }),
    );
  });

  // A double-click's second half lands on the card that slid into its place.
  it("ignores the second click of a double-click on a card's button", () => {
    const onDecide = vi.fn();
    render(
      <NeedsYou
        state={{ ...initialState, approvals: [approval("x")] }}
        onDecide={onDecide}
        onAnswer={noop}
        onAnswerTask={async () => {}}
        onSelect={noop}
        onOpenTask={noop}
      />,
    );
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve, { detail: 2 });
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(approve, { detail: 1 });
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it("falls back to the list itself when nothing is left outside a dialog", () => {
    const one = { ...initialState, questions: [question("a")] };
    const { rerender } = render(view(one));
    screen.getByRole("textbox").focus();
    rerender(view(initialState));
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Needs you" }),
    );
  });
});
