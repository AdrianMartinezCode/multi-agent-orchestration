import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { canMove, TASK_STATES } from "../src/adapters/sqlite/tasks.ts";

let dir: string;
let path: string;
let store: SqliteStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tasks-test-"));
  path = join(dir, "agents.db");
  store = new SqliteStore(path);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const newTask = (
  extra: Partial<Parameters<typeof store.tasks.create>[0]> = {},
) =>
  store.tasks.create({
    agent: "researcher",
    requestedBy: "external:term",
    input: "compare X and Y",
    ...extra,
  });

describe("task state machine", () => {
  it("allows only A2A moves and never leaves a final state", () => {
    const allowed = TASK_STATES.flatMap((from) =>
      TASK_STATES.filter((to) => canMove(from, to)).map(
        (to) => `${from}>${to}`,
      ),
    );
    expect(allowed).toEqual([
      "submitted>working",
      "submitted>failed",
      "submitted>canceled",
      "working>input-required",
      "working>completed",
      "working>failed",
      "working>canceled",
      "input-required>working",
      "input-required>failed",
      "input-required>canceled",
    ]);
  });
});

describe("SqliteTasks", () => {
  it("creates a submitted task in its own thread with seq 1", () => {
    const t = newTask({ budgetUsd: 3 });
    expect(t).toMatchObject({
      agent: "researcher",
      requestedBy: "external:term",
      state: "submitted",
      thread: `task:${t.id}`,
      budgetUsd: 3,
      costUsd: 0,
    });
    expect(t.id).toMatch(/^t_[0-9a-f]{8}$/);
    expect(t.parentTaskId).toBeUndefined();
    expect(store.tasks.events(t.id)).toMatchObject([
      { seq: 1, type: "task.state", data: { state: "submitted" } },
    ]);
  });

  it("moves through states, recording each with result and error", () => {
    const t = newTask();
    store.tasks.setState(t.id, "working");
    store.tasks.setState(t.id, "input-required");
    store.tasks.setState(t.id, "working");
    const done = store.tasks.setState(t.id, "completed", {
      result: "runs/x/report.md",
    });
    expect(done.state).toBe("completed");
    expect(done.result).toBe("runs/x/report.md");
    expect(
      store.tasks.events(t.id).map((e) => [e.seq, e.data.state, e.data.from]),
    ).toEqual([
      [1, "submitted", undefined],
      [2, "working", "submitted"],
      [3, "input-required", "working"],
      [4, "working", "input-required"],
      [5, "completed", "working"],
    ]);
  });

  it("refuses a move the machine does not allow, and changes nothing", () => {
    const t = newTask();
    expect(() => store.tasks.setState(t.id, "completed")).toThrow(
      /is submitted, cannot become completed/,
    );
    store.tasks.setState(t.id, "canceled");
    expect(() => store.tasks.setState(t.id, "working")).toThrow(/canceled/);
    expect(store.tasks.get(t.id)?.state).toBe("canceled");
    expect(store.tasks.events(t.id)).toHaveLength(2);
    expect(() => store.tasks.setState("t_missing", "working")).toThrow(
      /no task/,
    );
  });

  it("numbers events per task and reads after a cursor", () => {
    const a = newTask();
    const b = newTask();
    store.tasks.append(a.id, "run.started", { run: "r1" });
    store.tasks.append(b.id, "run.started", { run: "r2" });
    store.tasks.append(a.id, "tool.called", { name: "WebSearch" });
    expect(store.tasks.events(a.id).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(store.tasks.events(b.id).map((e) => e.seq)).toEqual([1, 2]);
    expect(store.tasks.events(a.id, 1)).toMatchObject([
      { seq: 2, type: "run.started", data: { run: "r1" } },
      { seq: 3, type: "tool.called", data: { name: "WebSearch" } },
    ]);
    expect(store.tasks.events(a.id, 1, 1).map((e) => e.seq)).toEqual([2]);
    expect(store.tasks.events(a.id, 3)).toEqual([]);
  });

  it("walks the parent chain nearest first", () => {
    const root = newTask({ agent: "planner", requestedBy: "human" });
    const mid = newTask({ requestedBy: "planner", parentTaskId: root.id });
    const leaf = newTask({
      agent: "writer",
      requestedBy: "researcher",
      parentTaskId: mid.id,
    });
    expect(store.tasks.chain(leaf.id).map((t) => t.id)).toEqual([
      leaf.id,
      mid.id,
      root.id,
    ]);
    expect(store.tasks.chain("t_missing")).toEqual([]);
  });

  it("counts open tasks per caller and running tasks per agent", () => {
    const a = newTask({ requestedBy: "planner" });
    const b = newTask({ requestedBy: "planner" });
    newTask({ requestedBy: "human" });
    expect(store.tasks.openCount("planner")).toBe(2);
    expect(store.tasks.runningCount("researcher")).toBe(0);
    store.tasks.setState(a.id, "working");
    store.tasks.setState(b.id, "working");
    store.tasks.setState(b.id, "input-required");
    expect(store.tasks.runningCount("researcher")).toBe(2);
    store.tasks.setState(a.id, "completed", { result: "ok" });
    expect(store.tasks.openCount("planner")).toBe(1);
    expect(store.tasks.runningCount("researcher")).toBe(1);
  });

  it("adds cost, lists newest first, filters by caller, and survives reopen", () => {
    const a = newTask({ requestedBy: "planner" });
    const b = newTask();
    store.tasks.addCost(a.id, 0.25);
    store.tasks.addCost(a.id, 0.5);
    expect(store.tasks.list().map((t) => t.id)).toEqual([b.id, a.id]);
    expect(
      store.tasks.list({ requestedBy: "planner" }).map((t) => t.id),
    ).toEqual([a.id]);
    store.close();
    store = new SqliteStore(path);
    expect(store.tasks.get(a.id)?.costUsd).toBe(0.75);
    expect(store.tasks.events(a.id)).toHaveLength(1);
  });
});
