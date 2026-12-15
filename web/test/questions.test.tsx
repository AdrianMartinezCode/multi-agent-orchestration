// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionCard } from "../src/components/QuestionCard.tsx";
import {
  initialState,
  reducer,
  shownState,
  type UiState,
} from "../src/model.ts";
import { rowView } from "../src/rows.ts";
import type { AgentCard, LiveEventBody, Question } from "../src/wire.ts";

afterEach(cleanup);

const q = (over: Partial<Question> = {}): Question => ({
  id: "q1",
  agent: "coder",
  thread: "t1",
  messageId: "m1",
  question: "Which?",
  options: ["a", "b", "c"],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const card = (question: Question) => {
  const onAnswer = vi.fn();
  const onSelect = vi.fn();
  render(
    <QuestionCard
      question={question}
      onAnswer={onAnswer}
      onSelect={onSelect}
    />,
  );
  return { onAnswer, onSelect };
};

describe("QuestionCard (ADR 0055)", () => {
  it("answers with one click on an option, and links to the thread", () => {
    const { onAnswer, onSelect } = card(q());
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(onAnswer).toHaveBeenCalledWith("q1", { choices: ["b"] });
    fireEvent.click(screen.getByText("Open thread t1"));
    expect(onSelect).toHaveBeenCalledWith("t1");
    expect(screen.queryByText("Send answer")).toBeNull();
  });

  it("Other… sends free text", () => {
    const { onAnswer } = card(q());
    fireEvent.click(screen.getByText("Other…"));
    const send = screen.getByText("Send answer") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("your answer"), {
      target: { value: "  neither  " },
    });
    fireEvent.click(send);
    expect(onAnswer).toHaveBeenCalledWith("q1", { text: "neither" });
  });

  it("multiple: tick several, then send", () => {
    const { onAnswer } = card(q({ multiple: true }));
    fireEvent.click(screen.getByLabelText("a"));
    fireEvent.click(screen.getByLabelText("c"));
    fireEvent.click(screen.getByLabelText("a"));
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("b"));
    fireEvent.click(screen.getByText("Send answer"));
    expect(onAnswer).toHaveBeenCalledWith("q1", { choices: ["c", "b"] });
  });

  it("a question without options is a text box", () => {
    const { onAnswer } = card(q({ options: [] }));
    expect(screen.queryByText("Other…")).toBeNull();
    fireEvent.change(screen.getByLabelText("your answer"), {
      target: { value: "42" },
    });
    fireEvent.click(screen.getByText("Send answer"));
    expect(onAnswer).toHaveBeenCalledWith("q1", { text: "42" });
  });
});

describe("a proposed answer (ADR 0144)", () => {
  const proposal = {
    answer: "**b** — soon",
    by: "external:term",
    at: "2026-12-01T10:05:00.000Z",
  };

  it("shows who proposed what as plain text, and Confirm sends the proposal's time", () => {
    const { onAnswer } = card(q({ proposal }));
    expect(
      screen.getByText("Proposed by external:term: **b** — soon"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onAnswer).toHaveBeenCalledWith("q1", { confirm: proposal.at });
    // The usual options stay: the human may answer otherwise.
    fireEvent.click(screen.getByRole("button", { name: "c" }));
    expect(onAnswer).toHaveBeenLastCalledWith("q1", { choices: ["c"] });
  });

  it("shows no Confirm without a proposal", () => {
    card(q());
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("a live proposal replaces the pending question", () => {
    let s: UiState = { ...initialState };
    s = reducer(s, ev({ type: "question_asked", question: q() }));
    s = reducer(
      s,
      ev({ type: "question_proposed", question: q({ proposal }) }),
    );
    expect(s.questions).toEqual([q({ proposal })]);
  });
});

const ev = (e: LiveEventBody) => ({
  type: "event" as const,
  event: { ...e, at: "2026-12-01T10:00:01.000Z" },
});

describe("questions in the model", () => {
  const agent: AgentCard = {
    id: "coder",
    state: "idle",
    pending: 0,
    queued: 0,
  };

  it("asked adds once, answered removes, and the agent shows waiting meanwhile", () => {
    let s: UiState = { ...initialState, agents: [agent] };
    s = reducer(s, ev({ type: "question_asked", question: q() }));
    s = reducer(s, ev({ type: "question_asked", question: q() }));
    expect(s.questions).toHaveLength(1);
    expect(shownState(s, agent)).toBe("waiting");
    s = reducer(
      s,
      ev({ type: "question_answered", question: q({ status: "answered" }) }),
    );
    expect(s.questions).toEqual([]);
    expect(shownState(s, agent)).toBe("idle");
  });

  it("keeps a live ask_human call in the transcript as a question", () => {
    let s: UiState = initialState;
    s = reducer(
      s,
      ev({
        type: "turn_started",
        agent: "coder",
        message: {
          id: "m1",
          thread: "t1",
          from: "human",
          to: "coder",
          kind: "tell",
          body: "x",
          hops: 0,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      }),
    );
    s = reducer(
      s,
      ev({
        type: "tool_result",
        agent: "coder",
        messageId: "m1",
        call: {
          id: "c",
          name: "ask_human",
          args: { question: "Which?", options: ["a", "b"] },
        },
        result: "asked (question q1)",
        decision: { decision: "allow", rule: "ask_human_any/0" },
      }),
    );
    const row = s.rows.at(-1);
    expect(row && rowView(row)).toEqual({
      kind: "question",
      head: ["", "coder", " asks you"],
      body: "Which?\n- a\n- b",
    });
  });
});

describe("a cancelled turn", () => {
  it("leaves the agent idle and says it was cancelled (ADR 0058)", () => {
    const agent: AgentCard = {
      id: "coder",
      state: "idle",
      pending: 0,
      queued: 0,
    };
    let s: UiState = { ...initialState, agents: [agent] };
    const message = {
      id: "m1",
      thread: "t1",
      from: "human",
      to: "coder",
      kind: "tell" as const,
      body: "x",
      hops: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    s = reducer(s, ev({ type: "turn_started", agent: "coder", message }));
    s = reducer(
      s,
      ev({
        type: "turn_finished",
        agent: "coder",
        messageId: "m1",
        status: "cancelled",
        error: "cancelled by the human",
      }),
    );
    expect(s.agents[0]?.state).toBe("idle");
    const row = s.rows.at(-1);
    expect(row && rowView(row)?.head).toEqual([
      "",
      "coder",
      " stopped: cancelled by you",
    ]);
  });
});
