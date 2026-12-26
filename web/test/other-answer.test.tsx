// @vitest-environment jsdom
// An answer never includes text the human cannot see: two cards of one
// question show the same "Other" text.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionCard } from "../src/components/QuestionCard.tsx";
import { DraftsContext, draftStore } from "../src/hooks/useDraft.ts";
import type { Question } from "../src/wire.ts";
import { AT, click, fieldValue, type } from "./page-harness.tsx";

afterEach(cleanup);

const question: Question = {
  id: "q1a2b3c4",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  question: "Which language?",
  options: ["Python", "Go"],
  multiple: false,
  status: "pending",
  createdAt: AT,
};

/** Types "Other" text in the drawer's card and returns the chat card's box. */
const typeInOneCard = async (q: Question) => {
  render(
    <DraftsContext.Provider value={draftStore()}>
      <QuestionCard question={q} onAnswer={vi.fn()} />
      <QuestionCard question={q} onAnswer={vi.fn()} inline />
    </DraftsContext.Provider>,
  );
  const drawer = within(screen.getByRole("region", { name: /^question / }));
  await click(drawer.getByRole("button", { name: "Other…" }));
  type(drawer.getByRole("textbox", { name: "your answer" }), "Rust");
  const chat = within(screen.getByRole("region", { name: /^answer / }));
  return chat.queryByRole("textbox", { name: "your answer" });
};

describe("Other text typed in one card of a question", () => {
  it("shows on the other card of a multi-select question", async () => {
    const box = await typeInOneCard({ ...question, multiple: true });
    expect(box && fieldValue(box)).toBe("Rust");
  });

  it("shows on the other card of a single-select question", async () => {
    const box = await typeInOneCard(question);
    expect(box && fieldValue(box)).toBe("Rust");
  });
});
