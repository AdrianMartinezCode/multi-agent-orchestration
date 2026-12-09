// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NeedsYou } from "../src/components/NeedsYou.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type { Question } from "../src/wire.ts";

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

describe("NeedsYou focus", () => {
  it("moves focus into the list when the focused card is answered away", () => {
    const two = { ...initialState, questions: [question("a"), question("b")] };
    const { rerender } = render(view(two));
    const first = screen.getAllByRole("textbox")[0];
    first?.focus();
    expect(document.activeElement).toBe(first);
    // Answering removes the card: the focused element leaves the page.
    rerender(view({ ...two, questions: [question("b")] }));
    const list = screen.getByRole("region", { name: "Needs you" });
    expect(list.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("falls back to the list itself when nothing is left", () => {
    const one = { ...initialState, questions: [question("a")] };
    const { rerender } = render(view(one));
    screen.getByRole("textbox").focus();
    rerender(view(initialState));
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Needs you" }),
    );
  });
});
