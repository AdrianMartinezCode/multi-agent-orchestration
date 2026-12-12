import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { applyTaskOps } from "../src/core/app/tasks.ts";

let store: SqliteStore;

beforeEach(() => {
  store = new SqliteStore(":memory:");
});

afterEach(() => store.close());

const titleOf = (thread: string) =>
  store.threads().find((t) => t.id === thread)?.title;

describe("thread titles", () => {
  it("titles a task thread by what was asked, not by an answer sent into it", () => {
    // A task whose own message is not in the thread (seeded, or imported).
    const task = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "Survey queue designs\nwith detail",
    });
    store.enqueue({
      thread: task.thread,
      from: "human",
      to: "researcher",
      kind: "reply",
      body: "Yes, go ahead with the second option",
      hops: 0,
    });
    expect(titleOf(task.thread)).toBe("Survey queue designs");
  });

  it("titles a task thread by its input, not by the Workspace line", () => {
    applyTaskOps(store, [
      {
        op: "create",
        id: "t_ws1",
        agent: "builder",
        input: "Fix the flaky test",
        requestedBy: "human",
        workspace: "/home/me/repo",
      },
    ]);
    expect(titleOf("task:t_ws1")).toBe("Fix the flaky test");
  });

  it("titles a workflow run by its request, not by the Workflow header", () => {
    applyTaskOps(store, [
      {
        op: "create",
        id: "t_wf1",
        agent: "lead",
        input:
          "Workflow: dev-change\nAdd rate limiting to the greeting API\nmore detail",
        requestedBy: "human",
        workspace: "/home/me/repo",
      },
      {
        op: "create",
        id: "t_wf2",
        agent: "lead",
        input: "Workflow: dev-change, file: spec.md\nFix the retry loop",
        requestedBy: "human",
      },
      {
        op: "create",
        id: "t_wf3",
        agent: "lead",
        input: "Workflow: dev-change",
        requestedBy: "human",
      },
    ]);
    expect(titleOf("task:t_wf1")).toBe("Add rate limiting to the greeting API");
    expect(titleOf("task:t_wf2")).toBe("Fix the retry loop");
    expect(titleOf("task:t_wf3")).toBe("dev-change");
  });

  it("titles an ordinary thread by its first message", () => {
    store.enqueue({
      thread: "t1",
      from: "human",
      to: "planner",
      kind: "tell",
      body: "Plan a trip\nto Lisbon",
      hops: 0,
    });
    expect(titleOf("t1")).toBe("Plan a trip");
  });
});
