// labelItem on an item that is already being labelled again: one task at a time.
import { beforeEach, describe, expect, it } from "vitest";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import {
  CURRENT,
  deps,
  jobs,
  made,
  mod,
  queue,
  reset,
  seed,
  store,
} from "./dispatcher-seed.ts";
import { SHA } from "./label-seed.ts";

beforeEach(reset);

const label = async (ref: string) => (await mod()).labelItem(deps(), ref);

describe("labelItem on a labelled item", () => {
  it("refuses a second call while the relabelling job is working", async () => {
    queue("t_a");
    store.evals.addLabel({
      id: "l_agent",
      taskId: "t_a",
      rubric: "overall",
      verdict: "pass",
      by: "eval-labeller",
      split: splitOf("t_a"),
      at: "2026-12-19T12:00:00.000Z",
      rubricSha: CURRENT,
    });
    expect(await label("t_a:overall")).toHaveProperty("taskId");
    expect(await label("t_a:overall")).toHaveProperty("error");
    expect(made()).toHaveLength(1);
    expect(jobs()).toHaveLength(1);
  });

  it("refuses an item with a working job at another rubric version", async () => {
    queue("t_a");
    seed("t_old", { agent: "eval-labeller" });
    store.evals.insertLabelJob({
      id: "lj_old",
      taskId: "t_a",
      rubric: "overall",
      rubricSha: SHA,
      attempt: 1,
      labelTaskId: "t_old",
      state: "working",
      verdict: null,
      rationale: null,
      evidence: [],
      error: null,
      model: null,
      createdAt: new Date().toISOString(),
      endedAt: null,
    });
    expect(await label("t_a:overall")).toHaveProperty("error");
    expect(made()).toEqual([]);
    expect(jobs()).toHaveLength(1);
  });
});
