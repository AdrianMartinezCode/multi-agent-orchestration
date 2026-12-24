// The labelling view (L2 P4): the state of each judged item (task, rubric), its
// order, filters and counts, and which items the dispatcher may take.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import {
  dispatchable,
  labellingView,
} from "../../../src/features/evals/app/labelling.ts";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import type { LabelJob } from "../../../src/features/evals/ports/store.ts";
import { judge, MODEL, rate, SHA, seedTask } from "./label-seed.ts";

const NOW = "2026-12-24T12:00:00.000Z";
const NEW_SHA = "c".repeat(40);

let db: ReturnType<typeof openDatabase>;
let store: SqliteEvals;
/** The current version of each rubric; null is a rubric with no file. */
let shas: Record<string, string | null>;
let held: Set<string>;
let costs: Map<string, number>;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
  shas = {};
  held = new Set();
  costs = new Map();
});
afterEach(() => db.close());

const view = (query?: Parameters<typeof labellingView>[1]) =>
  labellingView(
    {
      store,
      clock: { now: () => Date.parse(NOW) },
      rubricSha: (name: string) =>
        name in shas ? (shas[name] as string | null) : SHA,
      heldOut: (taskId: string) => held.has(taskId),
      taskCost: (taskId: string) => costs.get(taskId) ?? null,
      labeller: (agent: string) =>
        agent === "eval-labeller" || agent === "eval-labeller-sonnet",
    },
    query,
  );

const item = (taskId: string, rubric = "overall") =>
  view().items.find((i) => i.taskId === taskId && i.rubric === rubric);

const at = (hour: number): string =>
  `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`;

/** A completed task with one judge row. */
function judged(
  id: string,
  o: { agent?: string; rubric?: string; at?: string } = {},
): void {
  const { agent, ...row } = o;
  seedTask(db, id, agent === undefined ? {} : { agent });
  judge(store, id, "pass", row);
}

/** A labelling attempt of `taskId`; its labelling task is `lt_<taskId>_<attempt>`. */
function job(taskId: string, o: Partial<LabelJob> = {}): LabelJob {
  const attempt = o.attempt ?? 1;
  const rubricSha = o.rubricSha ?? SHA;
  const j: LabelJob = {
    id: `lj_${taskId}_${rubricSha}_${attempt}`,
    taskId,
    rubric: "overall",
    rubricSha,
    attempt,
    labelTaskId: `lt_${taskId}_${attempt}`,
    state: "working",
    verdict: null,
    rationale: null,
    evidence: [],
    error: null,
    model: null,
    createdAt: "2026-12-24T08:00:00.000Z",
    endedAt: null,
    ...o,
  };
  store.insertLabelJob(j);
  return j;
}

function label(
  taskId: string,
  by: string,
  verdict: "pass" | "fail" = "pass",
  rubricSha = SHA,
): void {
  store.addLabel({
    id: `l_${taskId}_${by}`,
    taskId,
    rubric: "overall",
    verdict,
    by,
    split: splitOf(taskId),
    at: "2026-12-24T09:00:00.000Z",
    ...(by === "eval-labeller" && { rubricSha, model: "opus" }),
  });
}

const EVIDENCE: LabelJob["evidence"] = [{ kind: "result", quote: "done" }];

/** The agent labelled `taskId`: its job ended and its label is stored. */
function agentLabelled(taskId: string): void {
  job(taskId, {
    state: "labelled",
    verdict: "pass",
    rationale: "it works",
    evidence: EVIDENCE,
    model: "opus",
    endedAt: "2026-12-24T09:00:00.000Z",
  });
  label(taskId, "eval-labeller");
}

describe("labelling item", () => {
  it("describes a judged item with its judges, rating and newest judge time", () => {
    seedTask(db, "t_a", { agent: "builder" });
    judge(store, "t_a", "fail", { sha: NEW_SHA, at: at(9), reason: "old" });
    judge(store, "t_a", "pass", { at: at(10), reason: "new" });
    rate(db, "t_a", "human", "mixed");

    const items = view().items;

    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      taskId: "t_a",
      rubric: "overall",
      rubricSha: SHA,
      agent: "builder",
      state: "queued",
      reason: null,
      labelTaskId: null,
      attempts: 0,
      startedAt: null,
      label: null,
      agentVerdict: null,
      rationale: null,
      evidence: [],
      costUsd: null,
      error: null,
      judges: expect.any(Array),
      feedback: "mixed",
      judgedAt: at(10),
    });
    expect(items[0]?.judges).toHaveLength(2);
    expect(items[0]?.judges).toEqual(
      expect.arrayContaining([
        {
          rubricSha: NEW_SHA,
          judgeModel: MODEL,
          verdict: "fail",
          reason: "old",
          at: at(9),
        },
        {
          rubricSha: SHA,
          judgeModel: MODEL,
          verdict: "pass",
          reason: "new",
          at: at(10),
        },
      ]),
    );
  });
});

describe("labeller tasks", () => {
  it("never lists the task of a labeller copy as an item", () => {
    judged("t_a", { agent: "eval-labeller-sonnet" });
    judged("t_b");
    expect(view().items.map((i) => i.taskId)).toEqual(["t_b"]);
  });
});

describe("labelling item state", () => {
  it("is labelled by the human even while a job is working", () => {
    judged("t_a");
    job("t_a");
    label("t_a", "human", "fail");
    expect(item("t_a")).toMatchObject({
      state: "labelled",
      reason: null,
      label: {
        verdict: "fail",
        by: "human",
        at: "2026-12-24T09:00:00.000Z",
        rubricSha: null,
        model: null,
      },
    });
  });

  it("is labelled with an agent label of the current rubric version", () => {
    judged("t_a");
    agentLabelled("t_a");
    expect(item("t_a")).toMatchObject({
      state: "labelled",
      label: {
        verdict: "pass",
        by: "eval-labeller",
        rubricSha: SHA,
        model: "opus",
      },
      labelTaskId: "lt_t_a_1",
      agentVerdict: "pass",
      rationale: "it works",
      evidence: EVIDENCE,
      attempts: 1,
      startedAt: null,
    });
  });

  it("is queued again when the agent label is for an older rubric version", () => {
    judged("t_a");
    agentLabelled("t_a");
    shas.overall = NEW_SHA;
    expect(item("t_a")).toMatchObject({
      state: "queued",
      rubricSha: NEW_SHA,
      attempts: 0,
    });
    expect(dispatchable(view().items).map((i) => i.taskId)).toEqual(["t_a"]);
  });

  it("needs a human when the task is held out, and is not dispatchable", () => {
    judged("t_a");
    held.add("t_a");
    expect(item("t_a")).toMatchObject({
      state: "needs_human",
      reason: "held_out",
    });
    expect(dispatchable(view().items)).toEqual([]);
  });

  it("is working, with its start time, while the job of the current version runs", () => {
    judged("t_a");
    job("t_a", { createdAt: "2026-12-24T11:30:00.000Z" });
    expect(item("t_a")).toMatchObject({
      state: "working",
      reason: null,
      labelTaskId: "lt_t_a_1",
      attempts: 1,
      startedAt: "2026-12-24T11:30:00.000Z",
    });
  });

  it("needs a human with the rationale and evidence when the agent was unsure", () => {
    judged("t_a");
    job("t_a", {
      state: "unsure",
      verdict: "unsure",
      rationale: "cannot tell",
      evidence: EVIDENCE,
    });
    expect(item("t_a")).toMatchObject({
      state: "needs_human",
      reason: "unsure",
      label: null,
      labelTaskId: "lt_t_a_1",
      agentVerdict: "unsure",
      rationale: "cannot tell",
      evidence: EVIDENCE,
      startedAt: null,
    });
  });

  it("is failed with the error and the summed cost after the second attempt fails", () => {
    judged("t_a");
    job("t_a", { state: "retried", error: "first" });
    job("t_a", { attempt: 2, state: "failed", error: "budget spent" });
    costs.set("lt_t_a_1", 0.25);
    costs.set("lt_t_a_2", 0.5);
    expect(item("t_a")).toMatchObject({
      state: "failed",
      error: "budget spent",
      attempts: 2,
      costUsd: 0.75,
      labelTaskId: "lt_t_a_2",
    });
  });

  it("is queued when the only job is for an older rubric version", () => {
    judged("t_a");
    job("t_a", { state: "unsure", verdict: "unsure", rubricSha: NEW_SHA });
    expect(item("t_a")).toMatchObject({
      state: "queued",
      reason: null,
      attempts: 0,
    });
  });

  it("is queued with no label and no job while the switch is off", () => {
    judged("t_a");
    expect(view().settings.enabled).toBe(false);
    expect(item("t_a")?.state).toBe("queued");
    expect(dispatchable(view().items).map((i) => i.taskId)).toEqual(["t_a"]);
  });

  it("is queued when the only label is the task's feedback", () => {
    judged("t_a");
    rate(db, "t_a", "human", "bad");
    expect(item("t_a")).toMatchObject({
      state: "queued",
      label: { verdict: "fail", by: "feedback:human" },
      feedback: "bad",
    });
  });

  it("leaves out the judged tasks of the judge and the labeller", () => {
    judged("t_a");
    judged("t_judge", { agent: "eval-judge" });
    judged("t_labeller", { agent: "eval-labeller" });
    expect(view().items.map((i) => i.taskId)).toEqual(["t_a"]);
    expect(view().counts.queued).toBe(1);
  });

  it("is failed with no rubric when the rubric file is gone, and is not dispatchable", () => {
    judged("t_a");
    shas.overall = null;
    expect(item("t_a")).toMatchObject({
      state: "failed",
      error: "no rubric",
      rubricSha: "",
    });
    expect(dispatchable(view().items)).toEqual([]);
  });
});

describe("human label over the agent's", () => {
  it("keeps the agent's verdict, rationale, evidence and task, also after the rubric changes", () => {
    judged("t_a");
    agentLabelled("t_a");
    label("t_a", "human", "fail");
    const expected = {
      state: "labelled",
      label: { verdict: "fail", by: "human" },
      agentVerdict: "pass",
      rationale: "it works",
      evidence: EVIDENCE,
      labelTaskId: "lt_t_a_1",
    };
    expect(item("t_a")).toMatchObject(expected);
    shas.overall = NEW_SHA;
    expect(item("t_a")).toMatchObject(expected);
  });

  it("stays when the running job later submits its own label", () => {
    judged("t_a");
    const running = job("t_a");
    label("t_a", "human", "fail");
    expect(item("t_a")?.label?.by).toBe("human");

    store.updateLabelJob(running.id, { state: "labelled", verdict: "pass" });
    label("t_a", "eval-labeller", "pass");

    expect(item("t_a")).toMatchObject({
      state: "labelled",
      label: { verdict: "fail", by: "human" },
    });
  });

  it("stays when the running job later fails", () => {
    judged("t_a");
    const running = job("t_a");
    label("t_a", "human", "fail");

    store.updateLabelJob(running.id, { state: "failed", error: "boom" });

    expect(item("t_a")).toMatchObject({
      state: "labelled",
      label: { verdict: "fail", by: "human" },
    });
  });
});

describe("labelling view", () => {
  it("orders needs_human and failed, then working, queued and labelled, newest first in each", () => {
    judged("t_held", { at: at(10) });
    held.add("t_held");
    judged("t_failed", { at: at(11) });
    job("t_failed", { state: "failed", error: "boom" });
    judged("t_unsure", { at: at(12) });
    job("t_unsure", { state: "unsure", verdict: "unsure" });
    judged("t_working_old", { at: at(13) });
    job("t_working_old");
    judged("t_working_new", { at: at(14) });
    job("t_working_new");
    judged("t_queued_old", { at: at(9) });
    judged("t_queued_new", { at: at(15) });
    judged("t_labelled_old", { at: at(8) });
    label("t_labelled_old", "human");
    judged("t_labelled_new", { at: at(16) });
    label("t_labelled_new", "human");

    expect(view().items.map((i) => i.taskId)).toEqual([
      "t_unsure",
      "t_failed",
      "t_held",
      "t_working_new",
      "t_working_old",
      "t_queued_new",
      "t_queued_old",
      "t_labelled_new",
      "t_labelled_old",
    ]);
  });

  it("filters the items by state and keeps the counts of every state", () => {
    judged("t_q");
    judged("t_w");
    job("t_w");
    judged("t_l");
    label("t_l", "human");
    judged("t_h");
    held.add("t_h");
    judged("t_f");
    job("t_f", { state: "failed" });

    const v = view({ state: "working" });

    expect(v.items.map((i) => i.taskId)).toEqual(["t_w"]);
    expect(v.counts).toEqual({
      queued: 1,
      working: 1,
      labelled: 1,
      needs_human: 1,
      failed: 1,
    });
  });

  it("filters the items and the counts by rubric", () => {
    judged("t_a");
    judged("t_b", { rubric: "tone" });
    judge(store, "t_a", "pass", { rubric: "tone" });

    const v = view({ rubric: "tone" });

    expect(v.items.map((i) => [i.taskId, i.rubric]).sort()).toEqual([
      ["t_a", "tone"],
      ["t_b", "tone"],
    ]);
    expect(v.counts).toEqual({
      queued: 2,
      working: 0,
      labelled: 0,
      needs_human: 0,
      failed: 0,
    });
  });

  it("returns 50 items by default and never more than 200", () => {
    for (let i = 0; i < 210; i++) judged(`t_${i}`);
    expect(view().items).toHaveLength(50);
    expect(view({ limit: 999 }).items).toHaveLength(200);
    expect(view({ limit: 3 }).items).toHaveLength(3);
    expect(view({ limit: 3 }).counts.queued).toBe(210);
  });

  it("skips the first items by offset", () => {
    for (const [i, id] of ["t_a", "t_b", "t_c", "t_d"].entries()) {
      judged(id, { at: at(10 + i) });
    }
    expect(view({ limit: 2, offset: 1 }).items.map((i) => i.taskId)).toEqual([
      "t_c",
      "t_b",
    ]);
    expect(view({ offset: 3 }).items.map((i) => i.taskId)).toEqual(["t_a"]);
  });

  it("gives the settings and what labelling spent since UTC midnight against the cap", () => {
    store.setLabellingSettings({ dailyUsd: 3 });
    const spent = (id: string, cost: number, created: string): void => {
      seedTask(db, id, { by: "evals:label", created });
      db.prepare("UPDATE tasks SET cost_usd = ? WHERE id = ?").run(cost, id);
    };
    spent("t_today", 0.5, "2026-12-24T00:30:00.000Z");
    spent("t_yesterday", 1, "2026-12-23T23:30:00.000Z");

    const v = view();

    expect(v.settings).toEqual({
      enabled: false,
      maxRunning: 2,
      dailyUsd: 3,
      taskUsd: 1,
    });
    expect(v.today).toEqual({ spentUsd: 0.5, capUsd: 3 });
  });

  it("dispatches the queued items only, oldest judged first", () => {
    judged("t_new", { at: at(12) });
    judged("t_old", { at: at(10) });
    judged("t_working", { at: at(8) });
    job("t_working");
    judged("t_labelled", { at: at(9) });
    label("t_labelled", "human");

    expect(dispatchable(view().items).map((i) => i.taskId)).toEqual([
      "t_old",
      "t_new",
    ]);
  });
});
