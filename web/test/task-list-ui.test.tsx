// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskList } from "../src/components/TaskList.tsx";
import type { Task } from "../src/wire.ts";

afterEach(cleanup);

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  agent: "lead",
  requestedBy: "human",
  thread: `task:${id}`,
  input: `input ${id}`,
  state: "working",
  costUsd: 0.1,
  createdAt: `2026-12-01T10:00:0${id.length}.000Z`,
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const tasks = [
  task("a", { input: "Add a `team` filter" }),
  task("b", { state: "input-required" }),
  task("c", { parentTaskId: "a", agent: "architect", budgetUsd: 0.1 }),
  task("d", { state: "completed" }),
];

const show = (over: Partial<Parameters<typeof TaskList>[0]> = {}) =>
  render(
    <TaskList
      tasks={tasks}
      teams={[]}
      selected={null}
      onSelect={() => {}}
      onNew={() => {}}
      {...over}
    />,
  );

describe("TaskList", () => {
  it("opens on the Open filter with counts, pressed state and a group", () => {
    show();
    const group = screen.getByRole("group", { name: "Task filters" });
    expect(group).toBeTruthy();
    const open = screen.getByRole("button", { name: /^Open/ });
    expect(open.getAttribute("aria-pressed")).toBe("true");
    expect(open.textContent).toContain("3");
    expect(
      screen
        .getByRole("button", { name: /^Done/ })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("pins the task that needs you first and hides done ones", () => {
    show();
    const items = screen.getAllByRole("button", { name: /^lead|architect/ });
    expect(items[0]?.textContent).toContain("input b");
    expect(screen.queryByText("input d")).toBeNull();
  });

  it("renders backticks as code and nests the subtask", () => {
    const { container } = show();
    expect(container.querySelector("code")?.textContent).toBe("team");
    expect(container.textContent).not.toContain("`");
    expect(container.querySelector(".task-item.depth-1")).toBeTruthy();
  });

  it("switches filter, and says so when a filter is empty", () => {
    show({ tasks: [task("d", { state: "completed" })] });
    expect(screen.getByText(/No open tasks/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Done/ }));
    expect(screen.getByText("input d")).toBeTruthy();
  });

  it("shows a budget meter that warns near the limit", () => {
    const { container } = show({
      tasks: [task("c", { budgetUsd: 0.1, costUsd: 0.09 })],
    });
    expect(container.querySelector(".meter.near")).toBeTruthy();
    expect(screen.getByText(/near limit/)).toBeTruthy();
  });

  it("draws New task as a bordered secondary button", () => {
    show();
    expect(
      screen.getByRole("button", { name: "New task" }).className,
    ).toContain("secondary");
  });

  it("selects a task and starts a new one", () => {
    const onSelect = vi.fn();
    const onNew = vi.fn();
    show({ onSelect, onNew });
    fireEvent.click(screen.getByText("input b"));
    expect(onSelect).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "New task" }));
    expect(onNew).toHaveBeenCalled();
  });
});
