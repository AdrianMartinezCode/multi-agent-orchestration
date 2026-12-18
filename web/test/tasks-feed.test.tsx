// @vitest-environment jsdom
// One /api/tasks answer feeds the nav count and the Tasks list (UX report
// t_daaa6497: two fetches per message event).
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TasksView } from "../src/components/TasksView.tsx";
import { useWorld } from "../src/hooks/useWorld.ts";
import type { Task } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: {
    agents: vi.fn(),
    teams: vi.fn(),
    plugins: vi.fn(),
    log: vi.fn(),
    approvals: vi.fn(),
    questions: vi.fn(),
    threads: vi.fn(),
    tasks: vi.fn(),
  },
}));
const { api } = await import("../src/api.ts");

/** An EventSource the test can push events through. */
class FakeSource {
  static last: FakeSource | undefined;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (m: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener(type: string, fn: (m: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  close() {}
}

const AT = "2026-12-01T10:00:00.000Z";
const task = (id: string, state: Task["state"]): Task => ({
  id,
  agent: "architect",
  requestedBy: "human",
  thread: `task:${id}`,
  input: "do it",
  state,
  costUsd: 0,
  createdAt: AT,
  updatedAt: AT,
});

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeSource);
  vi.mocked(api.agents).mockResolvedValue([]);
  vi.mocked(api.teams).mockResolvedValue([]);
  vi.mocked(api.plugins).mockResolvedValue({ plugins: [] });
  vi.mocked(api.log).mockResolvedValue([]);
  vi.mocked(api.approvals).mockResolvedValue([]);
  vi.mocked(api.questions).mockResolvedValue([]);
  vi.mocked(api.threads).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("useWorld", () => {
  it("keeps the task list and asks /api/tasks once per message event", async () => {
    vi.useFakeTimers();
    vi.mocked(api.tasks).mockResolvedValue([
      task("t_1", "working"),
      task("t_2", "completed"),
    ]);
    const { result } = renderHook(() => useWorld());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.tasks).toHaveBeenCalledTimes(1);
    expect(result.current.tasks.map((t) => t.id)).toEqual(["t_1", "t_2"]);
    expect(result.current.openTasks).toBe(1);

    vi.mocked(api.tasks).mockResolvedValue([task("t_1", "completed")]);
    act(() => {
      FakeSource.last?.listeners.get("turn_finished")?.({
        data: JSON.stringify({ type: "turn_finished" }),
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(api.tasks).toHaveBeenCalledTimes(2);
    expect(result.current.tasks.map((t) => t.id)).toEqual(["t_1"]);
    expect(result.current.openTasks).toBe(0);
  });

  it("keeps the shown list and count when the tasks request fails on a reload", async () => {
    vi.mocked(api.tasks).mockResolvedValue([
      task("t_1", "working"),
      task("t_2", "input-required"),
    ]);
    const { result } = renderHook(() => useWorld());
    await act(async () => {});
    expect(result.current.openTasks).toBe(2);

    vi.mocked(api.tasks).mockRejectedValue(new Error("down"));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.tasks.map((t) => t.id)).toEqual(["t_1", "t_2"]);
    expect(result.current.openTasks).toBe(2);
    expect(result.current.state.tasks).toHaveLength(1);
  });

  it("leaves the count unset, not 0, when the first tasks request fails", async () => {
    vi.mocked(api.tasks).mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useWorld());
    await act(async () => {});
    expect(api.tasks).toHaveBeenCalled();
    expect(result.current.openTasks).toBeNull();
    expect(result.current.tasks).toEqual([]);
  });
});

describe("TasksView", () => {
  const view = (tasks: Task[], onReload = vi.fn(() => Promise.resolve())) => {
    render(
      <TasksView
        agents={[]}
        teams={[]}
        tasks={tasks}
        onReload={onReload}
        selected={null}
        onSelect={vi.fn()}
        onThread={vi.fn()}
        onError={vi.fn()}
      />,
    );
    return onReload;
  };

  it("draws the list it is given and never calls /api/tasks itself", async () => {
    vi.useFakeTimers();
    const reload = view([task("t_1", "working")]);
    await act(async () => {});
    expect(api.tasks).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1); // a fresh list when the view opens
  });

  it("asks the page to reload every 30 s, and not before", async () => {
    vi.useFakeTimers();
    const reload = view([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
