// pass@1 and pass^k of a run from its trial rows (ADR 0162 §2).
import { describe, expect, it } from "vitest";
import {
  summarizeRun,
  type TrialRow,
} from "../../../src/features/evals/domain/summary.ts";

const row = (
  caseId: string,
  trial: number,
  verdict: TrialRow["verdict"],
  o: Partial<TrialRow> = {},
): TrialRow => ({ caseId, trial, verdict, skipped: false, costUsd: 0, ...o });

describe("summarizeRun", () => {
  it("counts passes per case and takes pass@1 and pass^k from them", () => {
    const s = summarizeRun(
      [
        row("a", 1, "pass"),
        row("a", 2, "pass"),
        row("a", 3, "pass"),
        row("b", 1, "pass"),
        row("b", 2, "fail"),
        row("b", 3, "pass"),
      ],
      { a: 3, b: 3 },
    );
    expect(s.cases).toEqual([
      {
        caseId: "a",
        planned: 3,
        n: 3,
        c: 3,
        skipped: 0,
        passAt1: 1,
        passHatK: 1,
      },
      {
        caseId: "b",
        planned: 3,
        n: 3,
        c: 2,
        skipped: 0,
        passAt1: 2 / 3,
        passHatK: 0,
      },
    ]);
    expect(s.passAt1).toBeCloseTo((1 + 2 / 3) / 2);
    expect(s.passHatK).toBeCloseTo(0.5);
  });

  it("counts an unknown trial as not passed", () => {
    const s = summarizeRun([row("a", 1, "unknown"), row("a", 2, "pass")], {
      a: 2,
    });
    expect(s.cases[0]).toMatchObject({ n: 2, c: 1, passAt1: 0.5, passHatK: 0 });
  });

  it("leaves skipped trials out of n and counts them", () => {
    const s = summarizeRun(
      [
        row("a", 1, "pass"),
        row("a", 2, "unknown", { skipped: true }),
        row("a", 3, "unknown", { skipped: true }),
      ],
      { a: 3 },
    );
    expect(s.cases[0]).toMatchObject({
      n: 1,
      c: 1,
      skipped: 2,
      passAt1: 1,
      passHatK: null,
    });
    expect(s.skipped).toBe(2);
    expect(s.passHatK).toBeNull();
  });

  it("is empty with no rows, and sums the cost", () => {
    expect(summarizeRun([], {})).toMatchObject({
      cases: [],
      passAt1: null,
      passHatK: null,
      skipped: 0,
      costUsd: 0,
    });
    const s = summarizeRun(
      [
        row("a", 1, "pass", { costUsd: 0.5 }),
        row("a", 2, "fail", { costUsd: 0.25 }),
      ],
      { a: 2 },
    );
    expect(s.costUsd).toBe(0.75);
  });
});
