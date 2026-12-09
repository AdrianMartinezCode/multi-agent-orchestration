import { describe, expect, it } from "vitest";
import { initialState, needsYou, reducer } from "../src/model.ts";
import type { Approval, Question, Task } from "../src/wire.ts";

const at = "2026-12-01T10:00:00.000Z";
const question: Question = {
  id: "q1",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  question: "Which one?",
  options: [],
  multiple: false,
  status: "pending",
  createdAt: at,
};
const approval: Approval = {
  id: "a1",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  action: "tool:Bash",
  args: { command: "ls" },
  key: "k",
  rule: "tainted_thread/1",
  status: "pending",
  createdAt: at,
};
const task = (over: Partial<Task> = {}): Task => ({
  id: "t_00000001",
  agent: "researcher",
  requestedBy: "human",
  thread: "task:t_00000001",
  input: "look it up",
  state: "input-required",
  costUsd: 0,
  createdAt: at,
  updatedAt: at,
  ...over,
});

describe("needsYou", () => {
  it("is empty when nothing waits", () => {
    expect(needsYou(initialState)).toEqual({
      questions: [],
      approvals: [],
      tasks: [],
      count: 0,
    });
  });

  it("counts questions, approvals and the human's input-required tasks", () => {
    const mine = task({ id: "t_00000001" });
    const state = {
      ...initialState,
      questions: [question],
      approvals: [approval],
      tasks: [
        mine,
        task({ id: "t_00000002", requestedBy: "lead" }),
        task({ id: "t_00000003", state: "working" }),
      ],
    };
    const needs = needsYou(state);
    expect(needs.tasks).toEqual([mine]);
    expect(needs.questions).toEqual([question]);
    expect(needs.approvals).toEqual([approval]);
    expect(needs.count).toBe(3);
  });
});

describe("tasks action", () => {
  it("replaces the open tasks", () => {
    const first = task({ id: "t_00000001" });
    const second = task({ id: "t_00000002" });
    const s1 = reducer(initialState, { type: "tasks", tasks: [first] });
    expect(s1.tasks).toEqual([first]);
    const s2 = reducer(s1, { type: "tasks", tasks: [second] });
    expect(s2.tasks).toEqual([second]);
  });

  it("leaves questions and approvals alone", () => {
    const state = {
      ...initialState,
      questions: [question],
      approvals: [approval],
    };
    const next = reducer(state, { type: "tasks", tasks: [task()] });
    expect(next.questions).toEqual([question]);
    expect(next.approvals).toEqual([approval]);
  });
});
