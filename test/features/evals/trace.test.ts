// get_task_trace over a long trace (ADR 0168 §5): the head, the tail and every
// denied step stay, what was dropped is marked, and `offset` reads the rest.
// A held-out task is refused before any step is read (ADR 0167).
import { describe, expect, it } from "vitest";
import {
  type TraceSource,
  taskTrace,
} from "../../../src/features/evals/app/trace.ts";
import type { TrajectoryStep } from "../../../src/features/evals/domain/judge.ts";

const step = (
  i: number,
  decision: TrajectoryStep["decision"] = "allow",
): TrajectoryStep => ({
  tool: "tool:Bash",
  args: `step-${i} ${"x".repeat(150)}`,
  decision,
  ...(decision === "deny" && { rule: "bash_allowed/2" }),
});

function source(
  steps: TrajectoryStep[],
  o: { requestedBy?: string; holdout?: boolean } = {},
): TraceSource {
  return {
    task: (id) =>
      id === "t_1"
        ? {
            id,
            agent: "builder",
            thread: "task:t_1",
            input: "add slugify",
            result: "done",
            requestedBy: o.requestedBy ?? "human",
          }
        : null,
    chain: () => [{ requestedBy: o.requestedBy ?? "human" }],
    trajectory: () => steps,
    suiteOf: () => (o.holdout ? "holdout" : "regression"),
  };
}

const trace = (src: TraceSource, offset?: number) =>
  JSON.parse(taskTrace(src, "t_1", offset)) as {
    steps: TrajectoryStep[];
    totalSteps: number;
    offset?: number;
    next?: number;
    input?: string;
    error?: string;
  };

const numbered = (n: number) => Array.from({ length: n }, (_, i) => step(i));
const indexOf = (s: TrajectoryStep) => /^step-(\d+) /.exec(s.args)?.[1];

describe("get_task_trace of a short trace", () => {
  it("keeps every step and reports the total", () => {
    const out = trace(source(numbered(8)));
    expect(out.steps).toHaveLength(8);
    expect(out.totalSteps).toBe(8);
    expect(out.steps.some((s) => s.tool === "[cut]")).toBe(false);
  });
});

describe("get_task_trace of a long trace", () => {
  it("keeps the head and the tail and marks the middle it dropped", () => {
    const out = trace(source(numbered(250)));
    expect(out.totalSteps).toBe(250);
    const kept = out.steps.filter((s) => s.tool !== "[cut]").map(indexOf);
    expect(kept.slice(0, 5)).toEqual(["0", "1", "2", "3", "4"]);
    expect(kept.at(-1)).toBe("249");
    const mark = out.steps.find((s) => s.tool === "[cut]");
    expect(mark?.args).toMatch(/offset 5\b/);
    expect(JSON.stringify(out).length).toBeLessThan(24500);
  });

  it("keeps every denied step from the middle, in order, with its rule", () => {
    const steps = numbered(250);
    for (const i of [40, 41, 120, 200]) steps[i] = step(i, "deny");
    const out = trace(source(steps));
    const denied = out.steps.filter((s) => s.decision === "deny");
    expect(denied.map(indexOf)).toEqual(["40", "41", "120", "200"]);
    expect(denied.every((s) => s.rule === "bash_allowed/2")).toBe(true);
    // The order of the steps is kept, markers between the gaps.
    const order = out.steps
      .filter((s) => s.tool !== "[cut]")
      .map((s) => Number(indexOf(s)));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const marks = out.steps.filter((s) => s.tool === "[cut]");
    expect(marks.length).toBeGreaterThanOrEqual(2);
  });

  it("names the dropped range in each marker", () => {
    const steps = numbered(250);
    steps[100] = step(100, "deny");
    const out = trace(source(steps));
    const marks = out.steps
      .filter((s) => s.tool === "[cut]")
      .map((s) => s.args);
    expect(marks[0]).toContain("steps 5-99");
    expect(marks[1]).toContain("steps 101-");
  });

  it("stays under the size cap when denied steps are many", () => {
    const steps = numbered(400).map((s, i) => (i % 2 ? step(i, "deny") : s));
    const out = trace(source(steps));
    expect(JSON.stringify(out).length).toBeLessThan(24500);
    // The tail is not squeezed out by the denied steps.
    expect(indexOf(out.steps.at(-1) as TrajectoryStep)).toBe("399");
  });
});

describe("get_task_trace with an offset", () => {
  it("reads the steps from the offset on, in a page, without the input", () => {
    const out = trace(source(numbered(250)), 5);
    expect(out.offset).toBe(5);
    expect(indexOf(out.steps[0] as TrajectoryStep)).toBe("5");
    expect(out.input).toBeUndefined();
    expect(out.steps.length).toBeGreaterThan(20);
    expect(out.next).toBe(5 + out.steps.length);
    expect(JSON.stringify(out).length).toBeLessThan(24500);
  });

  it("walks the whole trace by following next", () => {
    const src = source(numbered(250));
    const seen: string[] = [];
    let offset: number | undefined = 5;
    for (let guard = 0; offset !== undefined && guard < 50; guard++) {
      const out = trace(src, offset);
      seen.push(...out.steps.map((s) => indexOf(s) ?? "?"));
      offset = out.next;
    }
    expect(seen[0]).toBe("5");
    expect(seen).toHaveLength(245);
    expect(seen.at(-1)).toBe("249");
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("has no next on the last page", () => {
    const out = trace(source(numbered(10)), 4);
    expect(out.steps).toHaveLength(6);
    expect(out.next).toBeUndefined();
  });

  it("is an error past the last step", () => {
    expect(taskTrace(source(numbered(10)), "t_1", 10)).toBe(
      "error: offset 10 is past the last step of task t_1 (10 steps)",
    );
  });
});

describe("get_task_trace of a held-out task", () => {
  it("refuses it with or without an offset, and shows no step", () => {
    const src = source(numbered(250), {
      requestedBy: "evals:e_1",
      holdout: true,
    });
    for (const offset of [undefined, 0, 7]) {
      const text = taskTrace(src, "t_1", offset);
      expect(text).toMatch(/^error:.*held-out/);
      expect(text).not.toContain("step-");
      expect(text).not.toContain("add slugify");
    }
  });
});
