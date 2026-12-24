// Labelling across rubric versions: CURRENT is the loaded rubric's version, SHA
// and OLDER are earlier ones.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChainContext } from "../../../src/core/app/chain/types.ts";
import {
  SUBMIT_LABEL,
  setLabelDeps,
} from "../../../src/features/evals/adapters/label-tools.ts";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import { itemState } from "../../../src/features/evals/domain/labelling.ts";
import type { LabelJob } from "../../../src/features/evals/ports/store.ts";
import {
  CURRENT,
  deps,
  end,
  jobs,
  made,
  queue,
  reset,
  seed,
  settings,
  store,
  tick,
} from "./dispatcher-seed.ts";
import { SHA } from "./label-seed.ts";

const OLDER = "0".repeat(40);

beforeEach(reset);
afterEach(() => setLabelDeps(null));

/** A job of t_a, with its labelling task. */
function job(
  rubricSha: string,
  state: LabelJob["state"],
  labelTaskId = "t_old",
): void {
  seed(labelTaskId, {
    agent: "eval-labeller",
    input: "Label item t_a:overall.",
  });
  store.evals.insertLabelJob({
    id: "lj_old",
    taskId: "t_a",
    rubric: "overall",
    rubricSha,
    attempt: 1,
    labelTaskId,
    state,
    verdict: null,
    rationale: null,
    evidence: [],
    error: null,
    model: null,
    createdAt: "2026-12-19T12:00:00.000Z",
    endedAt: null,
  });
}
function agentLabel(rubricSha: string): void {
  store.evals.addLabel({
    id: "l_agent",
    taskId: "t_a",
    rubric: "overall",
    verdict: "fail",
    by: "eval-labeller",
    split: splitOf("t_a"),
    at: "2026-12-19T12:00:00.000Z",
    rubricSha,
  });
}
/** A judged item whose job at the current version ended, then lost its label to another version. */
function outdated(): void {
  queue("t_a");
  job(CURRENT, "labelled");
  end("t_old", "completed");
  agentLabel(SHA);
  settings();
}

describe("itemState across rubric versions", () => {
  const state = (label: { by: string; rubricSha: string } | null) =>
    itemState({
      label,
      rubricSha: "new",
      heldOut: false,
      job: { state: "labelled", error: null },
    }).state;

  it("queues an item whose agent label is of another version, though a job at this one was labelled", () => {
    expect(state({ by: "eval-labeller", rubricSha: "old" })).toBe("queued");
  });

  it("keeps an item labelled when its job was labelled and there is no label", () => {
    expect(state(null)).toBe("labelled");
  });
});

describe("labellingTick across rubric versions", () => {
  it("dispatches an outdated item with the next attempt number", async () => {
    outdated();
    await tick();
    expect(made()).toHaveLength(1);
    expect(jobs()).toContainEqual(
      expect.objectContaining({
        rubricSha: CURRENT,
        attempt: 2,
        state: "working",
        labelTaskId: made()[0]?.id,
      }),
    );
  });

  it("retries a fresh job that starts past attempt 1 once, then fails it", async () => {
    outdated();
    await tick();
    expect(made()).toHaveLength(1);
    end(made()[0]?.id as string, "failed", "boom");
    await tick();
    expect(jobs().slice(1)).toMatchObject([
      { attempt: 2, state: "retried" },
      { attempt: 3, state: "working" },
    ]);
    end(jobs()[2]?.labelTaskId as string, "failed", "boom again");
    await tick();
    await tick();
    expect(jobs().slice(1)).toMatchObject([
      { attempt: 2, state: "retried" },
      { attempt: 3, state: "failed", error: "boom again" },
    ]);
    expect(made()).toHaveLength(2);
  });

  it("makes no task for an item with a working job at another version", async () => {
    queue("t_a");
    job(SHA, "working");
    store.tasks.setState("t_old", "working");
    settings({ maxRunning: 5 });
    await tick();
    expect(made()).toEqual([]);
    expect(jobs()).toHaveLength(1);
  });
});

describe("submit_label from a job at an older version", () => {
  async function submit(): Promise<void> {
    const made = SUBMIT_LABEL.toAction({
      id: "c1",
      name: SUBMIT_LABEL.name,
      args: {
        verdict: "pass",
        rationale: "it works",
        evidence: [{ kind: "file", path: "a.ts", line: 1, quote: "x" }],
      },
    });
    if ("error" in made) throw new Error(made.error);
    const { definitions, ids, clock } = deps();
    const ctx = {
      spec: { id: "eval-labeller", labelsEvals: true },
      trigger: { thread: "task:t_label" },
      approvals: { store },
      definitions,
      ids,
      clock,
    } as unknown as ChainContext;
    setLabelDeps({ store });
    const out = await SUBMIT_LABEL.execute(
      made.action,
      ctx,
      { decision: "allow", rule: "submit_label/1" },
      {} as never,
    );
    expect(JSON.parse(out as string)).toMatchObject({ recorded: true });
  }

  it("does not replace an agent label of the current version", async () => {
    queue("t_a");
    job(SHA, "working", "t_label");
    agentLabel(CURRENT);
    await submit();
    expect(store.evals.labels("overall")).toMatchObject([
      { verdict: "fail", rubricSha: CURRENT },
    ]);
    expect(store.evals.labelJobByTask("t_label")?.state).toBe("labelled");
  });

  it("replaces an agent label when none is of the current version", async () => {
    queue("t_a");
    job(SHA, "working", "t_label");
    agentLabel(OLDER);
    await submit();
    expect(store.evals.labels("overall")).toMatchObject([
      { verdict: "pass", rubricSha: SHA },
    ]);
    expect(store.evals.labelJobByTask("t_label")?.state).toBe("labelled");
  });
});
