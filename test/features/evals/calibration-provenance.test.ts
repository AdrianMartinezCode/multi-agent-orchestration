// Where a calibration's labels come from: the human's (and feedback) or an
// agent's, and which judge rows an agent label may be compared with.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import { calibrationRows } from "../../../src/features/evals/app/labels.ts";
import { calibrationLines } from "../../../src/features/evals/app/render.ts";
import {
  type CalibrationPair,
  calibrate,
} from "../../../src/features/evals/domain/calibration.ts";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import { idsIn, judge, rate, SHA, seedTask } from "./label-seed.ts";

const OTHER_SHA = "b".repeat(40);

let db: ReturnType<typeof openDatabase>;
let store: SqliteEvals;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = new SqliteEvals(db);
});
afterEach(() => db.close());

/** A label of `by`; an agent's records the rubric version it read and its model. */
const label = (
  taskId: string,
  verdict: "pass" | "fail",
  by: string,
  o: { sha?: string; model?: string } = {},
) =>
  store.addLabel({
    id: `l_${taskId}_${by}`,
    taskId,
    rubric: "overall",
    verdict,
    by,
    split: splitOf(taskId),
    at: "2026-12-19T10:00:00.000Z",
    ...(by === "eval-labeller" && {
      rubricSha: o.sha ?? SHA,
      model: o.model ?? "opus",
    }),
  });

/** 20 dev pairs the judge gets right, the last `agents` of them labelled by the agent. */
function twenty(agents: number) {
  for (const [i, id] of idsIn("dev", 20).entries()) {
    seedTask(db, id);
    const real = i % 2 === 0 ? "pass" : "fail";
    judge(store, id, real);
    label(id, real, i < 20 - agents ? "human" : "eval-labeller");
  }
  return calibrationRows({ store });
}

const pair = (
  taskId: string,
  by: string,
  model?: string,
  judged: CalibrationPair["judge"] = "pass",
) => ({
  taskId,
  judge: judged,
  label: "pass" as const,
  by,
  ...(model && { model }),
});

describe("calibration provenance", () => {
  it("counts 18 agent and 2 human dev pairs as a mixed basis", () => {
    expect(twenty(18)[0]).toMatchObject({
      n: 20,
      calibrated: true,
      humanLabels: 2,
      agentLabels: 18,
      basis: "mixed",
      agentModels: ["opus"],
    });
  });

  it("counts human and feedback labels as human, any other labeller as an agent with its model", () => {
    expect(
      calibrate([pair("a", "human"), pair("b", "feedback:alice")]),
    ).toMatchObject({
      humanLabels: 2,
      agentLabels: 0,
      basis: "human",
      agentModels: [],
    });
    expect(
      calibrate([
        pair("a", "eval-labeller", "sonnet"),
        pair("b", "eval-labeller", "opus"),
        pair("c", "eval-auditor", "opus"),
      ]),
    ).toMatchObject({
      humanLabels: 0,
      agentLabels: 3,
      basis: "agent",
      agentModels: ["opus", "sonnet"],
    });
  });

  it("counts labels over the pairs in n only, with no basis when there are none", () => {
    const skipped = pair("a", "eval-labeller", "opus", "unknown");
    expect(calibrate([skipped])).toMatchObject({
      n: 0,
      humanLabels: 0,
      agentLabels: 0,
      basis: null,
      agentModels: [],
    });
    expect(calibrate([skipped, pair("b", "human")])).toMatchObject({
      agentLabels: 0,
      basis: "human",
      agentModels: [],
    });
  });

  it("pairs an agent label only with judge rows of the rubric version it read", () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    judge(store, id, "pass");
    judge(store, id, "pass", { sha: OTHER_SHA });
    label(id, "pass", "eval-labeller", { sha: SHA });
    expect(calibrationRows({ store }).map((r) => [r.rubricSha, r.n])).toEqual([
      [SHA, 1],
      [OTHER_SHA, 0],
    ]);
  });

  it("pairs a human label with judge rows of every rubric version", () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    judge(store, id, "pass", { sha: OTHER_SHA });
    label(id, "pass", "human");
    expect(calibrationRows({ store })[0]).toMatchObject({
      rubricSha: OTHER_SHA,
      n: 1,
      humanLabels: 1,
      agentLabels: 0,
      basis: "human",
    });
  });

  it("pairs the user's rating over an agent label, for every rubric version", () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    rate(db, id, "human", "bad");
    label(id, "pass", "eval-labeller", { sha: SHA });
    judge(store, id, "pass");
    judge(store, id, "pass", { sha: OTHER_SHA });
    // The judge passed both, so the rating's fail shows as a false positive.
    const rated = { n: 1, tp: 0, fp: 1, humanLabels: 1, agentLabels: 0 };
    expect(calibrationRows({ store })).toMatchObject([
      { rubricSha: SHA, ...rated },
      { rubricSha: OTHER_SHA, ...rated },
    ]);
  });

  it("pairs a human label over the user's rating", () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    rate(db, id, "human", "bad");
    label(id, "pass", "human");
    judge(store, id, "pass");
    expect(calibrationRows({ store })).toMatchObject([
      { n: 1, tp: 1, fp: 0, humanLabels: 1, agentLabels: 0 },
    ]);
  });

  it("prints the label counts beside calibrated unless every label is human", () => {
    const flagLine = (agents: number) => {
      db.exec("DELETE FROM eval_labels; DELETE FROM eval_results");
      db.exec("DELETE FROM tasks");
      return calibrationLines(twenty(agents))[1];
    };
    expect(flagLine(20)).toMatch(/ calibrated \(agent 20, human 0\)$/);
    expect(flagLine(18)).toMatch(/ calibrated \(agent 18, human 2\)$/);
    expect(flagLine(0)).toMatch(/ calibrated$/);
  });
});
