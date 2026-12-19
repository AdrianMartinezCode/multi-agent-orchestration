// The version of a run on its grid (ADR 0168 §2): the commit its cases came from,
// and the ref when they came from one.
import { describe, expect, it } from "vitest";
import { runLines } from "../../../src/features/evals/app/render.ts";
import { runView } from "../../../src/features/evals/domain/run-view.ts";
import type { RunRecord } from "../../../src/features/evals/ports/store.ts";

const run = (o: Partial<RunRecord> = {}): RunRecord => ({
  id: "e_1",
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234def",
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd: 0,
  createdBy: "human",
  startedAt: "2026-12-19T10:00:00.000Z",
  endedAt: null,
  pid: null,
  host: null,
  ...o,
});

describe("runLines: the version", () => {
  it("shows the short sha, and the ref a run read its cases from", () => {
    const [first] = runLines(
      runView(run({ ref: "agent/designer", tree: "t1" }), []),
    );
    expect(first).toContain("abc1234");
    expect(first).toContain("ref agent/designer");
  });

  it("shows no ref for a run of the checkout", () => {
    const [first] = runLines(runView(run(), []));
    expect(first).toContain("abc1234");
    expect(first).not.toContain("ref ");
  });
});
