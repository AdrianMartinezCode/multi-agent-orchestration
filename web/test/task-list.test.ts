import { describe, expect, it } from "vitest";
import { filterCounts, splitCode, taskTree } from "../src/task-list.ts";
import type { Task } from "../src/wire.ts";

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  agent: "lead",
  requestedBy: "human",
  thread: `task:${id}`,
  input: `input ${id}`,
  state: "working",
  costUsd: 0,
  createdAt: `2026-12-01T10:00:0${id.length}.000Z`,
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const ids = (rows: { task: Task; depth: number }[]) =>
  rows.map((r) => `${r.depth}:${r.task.id}`);

describe("taskTree", () => {
  const all = [
    task("a", { createdAt: "2026-12-01T10:00:01.000Z" }),
    task("b", {
      state: "input-required",
      createdAt: "2026-12-01T10:00:02.000Z",
    }),
    task("c", {
      parentTaskId: "a",
      createdAt: "2026-12-01T10:00:03.000Z",
    }),
    task("d", { state: "completed", createdAt: "2026-12-01T10:00:04.000Z" }),
  ];

  it("pins input-required first and nests subtasks under their parent", () => {
    expect(ids(taskTree(all, "open"))).toEqual(["0:b", "0:a", "1:c"]);
  });

  it("shows done tasks only under Done and All", () => {
    expect(ids(taskTree(all, "done"))).toEqual(["0:d"]);
    expect(taskTree(all, "all")).toHaveLength(4);
  });

  it("filters Needs you and Working by state", () => {
    expect(ids(taskTree(all, "needs-you"))).toEqual(["0:b"]);
    expect(ids(taskTree(all, "working"))).toEqual(["0:a", "1:c"]);
  });

  it("lists a subtask at the top when its parent is filtered out", () => {
    const rows = [
      task("p", { state: "completed" }),
      task("k", { parentTaskId: "p" }),
    ];
    expect(ids(taskTree(rows, "open"))).toEqual(["0:k"]);
  });
});

describe("filterCounts", () => {
  it("counts each filter", () => {
    const rows = [
      task("a"),
      task("b", { state: "input-required" }),
      task("d", { state: "failed" }),
    ];
    expect(filterCounts(rows)).toEqual({
      open: 2,
      "needs-you": 1,
      working: 1,
      done: 1,
      all: 3,
    });
  });
});

describe("splitCode", () => {
  it("turns backtick spans into code parts", () => {
    expect(splitCode("Add a `team` filter")).toEqual([
      { code: false, text: "Add a " },
      { code: true, text: "team" },
      { code: false, text: " filter" },
    ]);
  });

  it("leaves an unmatched backtick as text", () => {
    expect(splitCode("a ` b")).toEqual([{ code: false, text: "a ` b" }]);
  });
});
