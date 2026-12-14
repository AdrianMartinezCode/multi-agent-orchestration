// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskPanel } from "../src/components/TaskPanel.tsx";
import { TasksView } from "../src/components/TasksView.tsx";
import { RefreshContext } from "../src/hooks/useFetched.ts";
import type { TaskDetail } from "../src/tasks.ts";
import type { Task, TaskEvent } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: { task: vi.fn(), tasks: vi.fn() },
}));
const { api } = await import("../src/api.ts");

/** Records every source made, its listeners and whether it was closed. */
class FakeSource {
  static all: FakeSource[] = [];
  closed = false;
  listeners = new Map<string, (m: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: (m: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
}

const AT = "2026-12-01T10:00:00.000Z";
const stateEvent = (seq: number, state: string): TaskEvent => ({
  taskId: "t_1",
  seq,
  type: "task.state",
  data: { state },
  at: AT,
});
const detail = (state: Task["state"]): TaskDetail => ({
  task: {
    id: "t_1",
    agent: "architect",
    requestedBy: "human",
    thread: "task:t_1",
    input: "do it",
    state,
    costUsd: 0,
    createdAt: AT,
    updatedAt: AT,
  },
  events: [stateEvent(1, state)],
  children: [],
  chain: [],
});

beforeEach(() => {
  FakeSource.all = [];
  vi.stubGlobal("EventSource", FakeSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("a task's own stream", () => {
  const open = async (state: Task["state"]) => {
    vi.mocked(api.task).mockResolvedValue(detail(state));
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
    await screen.findByText("Task for architect");
  };

  it.each(["completed", "failed", "canceled"] as const)(
    "is not opened for a %s task",
    async (state) => {
      await open(state);
      expect(FakeSource.all).toHaveLength(0);
    },
  );

  it("is opened once for a working task, closed and not reopened when it turns final", async () => {
    await open("working");
    expect(FakeSource.all).toHaveLength(1);
    expect(FakeSource.all[0]?.url).toBe("/api/tasks/t_1/stream?after=1");
    const source = FakeSource.all[0];
    vi.mocked(api.task).mockResolvedValue({
      ...detail("completed"),
      events: [stateEvent(1, "working"), stateEvent(2, "completed")],
    });
    act(() => {
      source?.listeners.get("task_event")?.({
        data: JSON.stringify(stateEvent(2, "completed")),
      });
    });
    await waitFor(() => expect(source?.closed).toBe(true));
    await waitFor(() => expect(api.task).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(FakeSource.all).toHaveLength(1);
  });
});

describe("the task list", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(api.tasks).mockResolvedValue([]);
  });

  const view = (n: number) => (
    <RefreshContext.Provider value={n}>
      <TasksView
        agents={[]}
        teams={[]}
        selected={null}
        onSelect={vi.fn()}
        onThread={vi.fn()}
        onError={vi.fn()}
      />
    </RefreshContext.Provider>
  );

  it("is not polled on a timer, and loads again when the refresh signal changes", async () => {
    const { rerender } = render(view(0));
    await act(async () => {});
    expect(api.tasks).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(api.tasks).toHaveBeenCalledTimes(1);

    rerender(view(1));
    await act(async () => {});
    expect(api.tasks).toHaveBeenCalledTimes(2);
  });
});
