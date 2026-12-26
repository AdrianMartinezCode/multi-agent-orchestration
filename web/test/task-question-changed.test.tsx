// @vitest-environment jsdom
// An answer typed for one question is not sent to the next one by accident.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskQuestionCard } from "../src/components/TaskQuestionCard.tsx";
import type { TaskDetail } from "../src/tasks.ts";
import type { Task, TaskEvent } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: { task: vi.fn() },
}));
const { api } = await import("../src/api.ts");

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const AT = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T10:05:00.000Z";
const task = (updatedAt: string): Task => ({
  id: "t_changed",
  agent: "planner",
  requestedBy: "human",
  thread: "task:t_changed",
  input: "do it",
  state: "input-required",
  costUsd: 0,
  createdAt: AT,
  updatedAt,
});
const detail = (seq: number, question: string): TaskDetail => ({
  task: task(AT),
  events: [
    {
      taskId: "t_changed",
      seq,
      type: "task.state",
      data: { state: "input-required", question },
      at: AT,
    } as unknown as TaskEvent,
  ],
  children: [],
  chain: [],
});

describe("TaskQuestionCard when the question changes", () => {
  it("holds a typed answer until the human keeps it", async () => {
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail(3, "Which audience?"))
      .mockResolvedValueOnce(detail(7, "Which length?"));
    const onAnswer = vi.fn(async () => {});
    const card = (at: string) => (
      <TaskQuestionCard task={task(at)} onAnswer={onAnswer} onOpen={() => {}} />
    );
    const { rerender } = render(card(AT));
    await screen.findByText("Which audience?");
    const box = screen.getByRole("textbox", { name: "answer to planner" });
    fireEvent.change(box, { target: { value: "Developers" } });
    rerender(card(LATER));
    await screen.findByText("Which length?");
    const enter = () =>
      act(async () => fireEvent.keyDown(box, { key: "Enter" }));

    expect(
      screen.queryByText(/The question changed after you typed this\./),
    ).not.toBeNull();
    await enter();
    expect(onAnswer).not.toHaveBeenCalled();

    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Keep this answer" }),
      ),
    );
    await enter();
    expect(onAnswer).toHaveBeenCalledWith("t_changed", "Developers", 7);
  });
});
