// sample_tasks, the picking (ADR 0168 §1): task ids weighted to failure signals,
// a few completed tasks for contrast, each with its signals. Pure.
import { describe, expect, it } from "vitest";
import {
  pickSignalTasks,
  signalsOf,
} from "../../../src/features/evals/app/task-sample.ts";
import type { ScorecardFact } from "../../../src/features/evals/ports/store.ts";

let seq = 0;
const fact = (o: Partial<ScorecardFact> & { id: string }): ScorecardFact => ({
  agent: "builder",
  state: "completed",
  createdAt: new Date(Date.UTC(2026, 11, 1, 10, seq++)).toISOString(),
  updatedAt: "2026-12-02T00:00:00.000Z",
  costUsd: 0,
  rating: null,
  autoRating: null,
  check: null,
  denials: 0,
  timeouts: 0,
  stalls: 0,
  retries: 0,
  turns: 1,
  toolCalls: 1,
  treeSize: 1,
  depthSum: 0,
  maxDepth: 0,
  rework: 0,
  questions: 0,
  approvals: 0,
  ...o,
});

describe("signalsOf", () => {
  it("names failed, cancelled, timeout, stalled, retried and rated below good", () => {
    expect(signalsOf(fact({ id: "a", state: "failed" }))).toEqual(["failed"]);
    expect(signalsOf(fact({ id: "a", state: "canceled" }))).toEqual([
      "cancelled",
    ]);
    expect(signalsOf(fact({ id: "a", timeouts: 1 }))).toEqual(["timeout"]);
    expect(signalsOf(fact({ id: "a", stalls: 2 }))).toEqual(["stalled"]);
    expect(signalsOf(fact({ id: "a", retries: 1 }))).toEqual(["retried"]);
    expect(signalsOf(fact({ id: "a", rating: "bad" }))).toEqual([
      "rated-below-good",
    ]);
    expect(signalsOf(fact({ id: "a", rating: "mixed" }))).toEqual([
      "rated-below-good",
    ]);
  });

  it("has none for a plain completed task or a good rating", () => {
    expect(signalsOf(fact({ id: "a" }))).toEqual([]);
    expect(signalsOf(fact({ id: "a", rating: "good" }))).toEqual([]);
  });

  it("lists several signals of one task", () => {
    expect(
      signalsOf(fact({ id: "a", state: "failed", timeouts: 1, retries: 1 })),
    ).toEqual(["failed", "timeout", "retried"]);
  });
});

describe("pickSignalTasks", () => {
  it("returns tasks with signals first, then contrast completed ones marked as such", () => {
    const facts = [
      fact({ id: "ok1" }),
      fact({ id: "bad1", state: "failed" }),
      fact({ id: "ok2" }),
      fact({ id: "bad2", timeouts: 1 }),
    ];
    const out = pickSignalTasks(facts, 4);
    expect(out.tasks.map((t) => t.id)).toEqual(["bad1", "bad2", "ok2"]);
    expect(out.tasks.map((t) => t.signals)).toEqual([
      ["failed"],
      ["timeout"],
      ["contrast"],
    ]);
    expect(out.tasks[0]).toMatchObject({
      agent: "builder",
      state: "failed",
    });
  });

  it("never returns more than n and keeps contrast to a few", () => {
    const facts = [
      ...Array.from({ length: 20 }, (_, i) =>
        fact({ id: `f${i}`, state: "failed" }),
      ),
      ...Array.from({ length: 20 }, (_, i) => fact({ id: `ok${i}` })),
    ];
    const out = pickSignalTasks(facts, 10);
    expect(out.tasks).toHaveLength(10);
    const contrast = out.tasks.filter((t) => t.signals[0] === "contrast");
    expect(contrast).toHaveLength(2);
  });

  it("does not let timeouts crowd out the other signals", () => {
    const facts = [
      ...Array.from({ length: 30 }, (_, i) =>
        fact({ id: `to${i}`, timeouts: 1 }),
      ),
      fact({ id: "fail1", state: "failed" }),
      fact({ id: "cancel1", state: "canceled" }),
      fact({ id: "rated1", rating: "bad" }),
    ];
    const ids = pickSignalTasks(facts, 5).tasks.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["fail1", "cancel1", "rated1"]));
    expect(ids.filter((id) => id.startsWith("to")).length).toBeLessThanOrEqual(
      2,
    );
  });

  it("takes the newest of a kind first", () => {
    const facts = [
      fact({ id: "old", state: "failed" }),
      fact({ id: "new", state: "failed" }),
    ];
    expect(pickSignalTasks(facts, 1).tasks.map((t) => t.id)).toEqual(["new"]);
  });

  it("leaves out tasks still running", () => {
    const facts = [
      fact({ id: "run", state: "working", timeouts: 1 }),
      fact({ id: "ok" }),
    ];
    expect(pickSignalTasks(facts, 5).tasks.map((t) => t.id)).toEqual(["ok"]);
  });

  it("says how many tasks it looked at and how many had a signal", () => {
    const facts = [
      fact({ id: "a", state: "failed" }),
      fact({ id: "b" }),
      fact({ id: "c" }),
    ];
    const out = pickSignalTasks(facts, 2);
    expect(out).toMatchObject({ considered: 3, withSignal: 1 });
  });

  it("returns nothing for no tasks", () => {
    expect(pickSignalTasks([], 5)).toEqual({
      tasks: [],
      considered: 0,
      withSignal: 0,
    });
  });
});
