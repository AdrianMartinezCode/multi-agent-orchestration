// @vitest-environment jsdom
// What the task panel says for a task with no recorded run, and its budget
// meter over the limit (UX report t_daaa6497, bugs 3 and 4).
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskPanel } from "../src/components/TaskPanel.tsx";
import type { TaskDetail } from "../src/tasks.ts";
import type { Task } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: { task: vi.fn(), replyTask: vi.fn() },
}));
const { api } = await import("../src/api.ts");

const AT = "2026-12-01T10:00:00.000Z";
const detail = (over: Partial<Task>): TaskDetail => ({
  task: {
    id: "t_1",
    agent: "builder",
    requestedBy: "human",
    thread: "task:t_1",
    input: "do it",
    state: "working",
    costUsd: 0,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  },
  events: [],
  children: [],
  chain: [],
});

beforeEach(() => {
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener() {}
      close() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const open = async (over: Partial<Task>) => {
  vi.mocked(api.task).mockResolvedValue(detail(over));
  render(
    <TaskPanel
      id="t_1"
      teams={[]}
      onTask={vi.fn()}
      onThread={vi.fn()}
      onError={vi.fn()}
      onChanged={vi.fn()}
    />,
  );
  await screen.findByText("Task for builder");
};

describe("a task with no recorded run", () => {
  it("says it waits in the queue only while it has not started", async () => {
    await open({ state: "submitted" });
    expect(screen.getByText(/waits in the queue/)).toBeTruthy();
  });

  it.each(["completed", "failed", "canceled"] as const)(
    "does not say a %s task is queued",
    async (state) => {
      await open({ state, result: "done" });
      expect(screen.queryByText(/waits in the queue/)).toBeNull();
      expect(screen.getByText(/No run was recorded/)).toBeTruthy();
    },
  );
});

describe("answering the task's question", () => {
  it("says which question the answer is for", async () => {
    const asked = detail({ state: "input-required" });
    asked.events = [
      {
        taskId: "t_1",
        seq: 3,
        type: "task.state",
        data: { state: "input-required", question: "Which audience?" },
        at: AT,
      },
    ] as unknown as TaskDetail["events"];
    vi.mocked(api.task).mockResolvedValue(asked);
    vi.mocked(api.replyTask).mockResolvedValue(asked.task);
    render(
      <TaskPanel
        id="t_1"
        teams={[]}
        onTask={vi.fn()}
        onThread={vi.fn()}
        onError={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    const box = await screen.findByRole("textbox", { name: "answer" });
    fireEvent.change(box, { target: { value: "Engineers." } });
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    expect(api.replyTask).toHaveBeenCalledWith("t_1", "Engineers.", 3);
  });
});

describe("the budget meter in the header", () => {
  it("says over budget when the task spent more than its limit", async () => {
    await open({ state: "completed", costUsd: 1.2, budgetUsd: 1 });
    expect(screen.getByText("$1.20 of $1.00 · over budget")).toBeTruthy();
    expect(screen.queryByText(/near limit/)).toBeNull();
  });
});
