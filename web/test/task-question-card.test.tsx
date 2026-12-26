// @vitest-environment jsdom
// The card of a task's question answers the question it shows, and only that.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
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
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const AT = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T10:05:00.000Z";
// Each test has its own task, so no draft is left over from another.
const task = (id: string, updatedAt = AT): Task => ({
  id,
  agent: "planner",
  requestedBy: "human",
  thread: `task:${id}`,
  input: "do it",
  state: "input-required",
  costUsd: 0,
  createdAt: AT,
  updatedAt,
});
const event = (
  taskId: string,
  seq: number,
  type: string,
  data: Record<string, unknown>,
) => ({ taskId, seq, type, data, at: AT }) as unknown as TaskEvent;
/** The task as read: its question is event `seq`, with other events around it. */
const detail = (id: string, seq: number, question: string): TaskDetail => ({
  task: task(id),
  events: [
    event(id, seq - 1, "run.started", {}),
    event(id, seq, "task.state", { state: "input-required", question }),
    event(id, seq + 1, "run.done", {}),
  ],
  children: [],
  chain: [],
});

const card = (t: Task, onAnswer: () => Promise<void>) => (
  <TaskQuestionCard task={t} onAnswer={onAnswer} onOpen={() => {}} />
);
const box = () =>
  screen.getByRole("textbox", {
    name: "answer to planner",
  }) as HTMLTextAreaElement;
/** Types an answer and tries both ways of sending it. */
const tryToAnswer = async () => {
  await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Send" })),
  );
};
const type = (value: string) =>
  fireEvent.change(box(), { target: { value } });

describe("TaskQuestionCard", () => {
  it("reads the question again when the task changes", async () => {
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail("t_new", 3, "Which audience?"))
      .mockResolvedValueOnce(detail("t_new", 7, "Which length?"));
    const onAnswer = vi.fn(async () => {});
    const { rerender } = render(card(task("t_new"), onAnswer));
    await screen.findByText("Which audience?");
    rerender(card(task("t_new", LATER), onAnswer));
    await waitFor(() => expect(api.task).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Which length?")).toBeTruthy();
  });

  it("hides the old question and blocks answering while the new one loads", async () => {
    vi.mocked(api.task)
      .mockResolvedValueOnce(detail("t_wait", 3, "Which audience?"))
      .mockReturnValueOnce(new Promise<TaskDetail>(() => {}));
    const onAnswer = vi.fn(async () => {});
    const { rerender } = render(card(task("t_wait"), onAnswer));
    await screen.findByText("Which audience?");
    type("Engineers.");
    await act(async () => rerender(card(task("t_wait", LATER), onAnswer)));
    expect(screen.queryByText("Which audience?")).toBeNull();
    expect(box().value).toBe("Engineers.");
    await tryToAnswer();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(box().value).toBe("Engineers.");
  });

  it("says which question the answer is for", async () => {
    vi.mocked(api.task).mockResolvedValue(
      detail("t_asked", 3, "Which audience?"),
    );
    const onAnswer = vi.fn(async () => {});
    render(card(task("t_asked"), onAnswer));
    await screen.findByText("Which audience?");
    type("Engineers.");
    await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
    expect(onAnswer).toHaveBeenCalledWith("t_asked", "Engineers.", 3);
  });

  it("blocks answering and offers Retry when the question does not load", async () => {
    vi.mocked(api.task)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(detail("t_fail", 3, "Which audience?"));
    const onAnswer = vi.fn(async () => {});
    render(card(task("t_fail"), onAnswer));
    expect(
      await screen.findByText("The question did not load."),
    ).toBeTruthy();
    type("Engineers.");
    await tryToAnswer();
    expect(onAnswer).not.toHaveBeenCalled();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Retry" })),
    );
    expect(api.task).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Which audience?")).toBeTruthy();
    expect(screen.queryByText("The question did not load.")).toBeNull();
  });
});

describe("api.replyTask", () => {
  it("posts the answer with the question it answers", async () => {
    const real =
      await vi.importActual<typeof import("../src/api.ts")>("../src/api.ts");
    const fetch = vi.fn(
      async (_path: string, _init?: RequestInit) => new Response("{}"),
    );
    vi.stubGlobal("fetch", fetch);
    const reply: (
      id: string,
      message: string,
      asked: number,
    ) => Promise<unknown> = real.api.replyTask;
    await reply("t_1", "Engineers.", 3);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      message: "Engineers.",
      asked: 3,
    });
  });
});
