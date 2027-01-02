// What labels a calibrated judge was calibrated on, shown beside its tiles and
// grades: the human's, an agent's, or both.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { SqliteDecisionReader } from "../../../src/adapters/out/sqlite/sqlite-decision.reader.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import type {
  EvalRunView,
  ScorecardsView,
} from "../../../src/contract/evals.ts";
import { scorecardLines } from "../../../src/features/evals/adapters/in/cli/get-scorecards.cli.ts";
import { runLines } from "../../../src/features/evals/adapters/in/cli/show-eval-run.cli.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import {
  type CalibrationRow,
  calibrationBasisLookup,
} from "../../../src/features/evals/domain/model/calibration.ts";
import type { EvalRun as RunRecord } from "../../../src/features/evals/domain/model/eval-run.ts";
import { splitOf } from "../../../src/features/evals/domain/model/judge.ts";
import type { Profile } from "../../../src/features/evals/domain/model/profile.ts";
import { runView } from "../../../src/features/evals/domain/model/run-view.ts";
import { buildScorecard } from "../../../src/features/evals/domain/model/scorecard.ts";
import type { SampledGrade } from "../../../src/features/evals/domain/model/scorecard-fact.ts";
import type { EvalsRepository } from "../../../src/features/evals/ports/out/evals.repository.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { createApp } from "../../support/app.ts";
import { idsIn, judge, MODEL, SHA, seedTask } from "./label-seed.ts";
import { scorecardOf } from "./scorecards-view.ts";

const profile: Profile = {
  name: "writer",
  description: "writer",
  scorecard: ["success"],
  dimensions: [
    {
      name: "covers-request",
      grader: "judge",
      rubric: "covers-request",
      value: "rate",
    },
  ],
  rubrics: ["covers-request"],
};

const run: RunRecord = {
  id: "e_1",
  target: "researcher",
  suite: "regression",
  kind: "regression",
  gitSha: null,
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd: 0,
  createdBy: "human",
  startedAt: "2026-12-19T10:00:00.000Z",
  endedAt: null,
  pid: null,
  host: null,
};

/** 20 dev tasks of `agent`, judged and labelled alike by the labelling agent: a calibrated judge. */
function agentCalibrated(
  db: ReturnType<typeof openDatabase>,
  store: EvalsRepository,
  agent: string,
) {
  for (const [i, id] of idsIn("dev", 20).entries()) {
    const real = i % 2 === 0 ? "pass" : "fail";
    seedTask(db, id, { agent });
    judge(store, id, real, { rubric: "covers-request" });
    store.evalLabels.add({
      id: `l_${i}`,
      taskId: id,
      rubric: "covers-request",
      verdict: real,
      by: "eval-labeller",
      split: splitOf(id),
      at: "2026-12-19T10:00:00.000Z",
      rubricSha: SHA,
      model: "opus",
    });
  }
}

const sampled = (taskId: string, judgeModel: string): SampledGrade => ({
  taskId,
  taskCreatedAt: "2026-12-15T10:00:00.000Z",
  dimension: "covers-request",
  grader: `judge:covers-request@${SHA}`,
  judgeModel,
  verdict: "pass",
});

/** A card whose two judges (models `a` and `b`) were calibrated on these labels. */
const cardOf = (
  a: "human" | "agent" | undefined,
  b: "human" | "agent" | undefined,
) =>
  buildScorecard("writer", profile, [], [], {
    grades: [sampled("t_1", "a"), sampled("t_2", "b")],
    calibrated: (_r, _s, model) => (model === "a" ? a : b) !== undefined,
    basisOf: (_r: string, _s: string, model: string) => (model === "a" ? a : b),
  });

const results = [
  {
    caseId: "summary",
    trial: 1,
    taskId: "t_1",
    dimension: "covers-request",
    verdict: "pass" as const,
    value: null,
    grader: `judge:covers-request@${SHA}`,
    reason: "ok",
    judgeModel: MODEL,
  },
  {
    caseId: "summary",
    trial: 1,
    taskId: "t_1",
    dimension: "trial",
    verdict: "pass" as const,
    value: 0,
    grader: "runner",
    reason: null,
  },
];

describe("calibratedBy", () => {
  it("marks a tile calibrated on agent labels only, and the scorecard says so", () => {
    const db = openDatabase(":memory:");
    const decisions = new SqliteDecisionReader(db);
    agentCalibrated(db, sqliteEvalsRepository(db, decisions), "writer");
    const repos = sqliteEvalsRepository(db, decisions);
    const card = scorecardOf(repos, "writer", profile);
    db.close();
    expect(card.total.judged?.["covers-request"]).toMatchObject({
      calibrated: true,
      calibratedBy: "agent",
    });
    expect(scorecardLines(card).join("\n")).toContain(
      "(calibrated on agent labels)",
    );
  });

  it("gives a tile the common basis of its judges, mixed when they differ, none when uncalibrated", () => {
    const by = (card: ReturnType<typeof cardOf>) =>
      card.total.judged?.["covers-request"];
    expect(by(cardOf("human", "human"))?.calibratedBy).toBe("human");
    expect(by(cardOf("human", "agent"))?.calibratedBy).toBe("mixed");
    expect(by(cardOf("agent", undefined))).not.toHaveProperty("calibratedBy");
  });

  it("prints mixed labels beside a tile, and nothing for human labels", () => {
    const line = (card: ReturnType<typeof cardOf>) =>
      scorecardLines(card).find((l) => l.includes("judged")) ?? "";
    expect(line(cardOf("human", "agent"))).toContain(
      "(calibrated on agent and human labels)",
    );
    expect(line(cardOf("human", "human"))).not.toContain("calibrated");
  });

  it("looks up the basis of a calibrated judge only", () => {
    const row = (judgeModel: string, calibrated: boolean) =>
      ({
        rubric: "overall",
        rubricSha: SHA,
        judgeModel,
        calibrated,
        basis: "agent",
      }) as unknown as CalibrationRow;
    const basisOf = calibrationBasisLookup([
      row("good", true),
      row("bad", false),
    ]);
    expect(basisOf("overall", SHA, "good")).toBe("agent");
    expect(basisOf("overall", SHA, "bad")).toBeUndefined();
    expect(basisOf("overall", SHA, "unseen")).toBeUndefined();
  });

  it("marks a run view grade with the basis of its calibrated judge", () => {
    const gradeOf = (calibrated: boolean) =>
      runView(
        run,
        results,
        () => calibrated,
        () => (calibrated ? "agent" : undefined),
      ).cases[0]?.trials[0]?.grades[0];
    expect(gradeOf(true)).toMatchObject({
      calibrated: true,
      calibratedBy: "agent",
    });
    expect(gradeOf(false)).not.toHaveProperty("calibratedBy");
  });

  it("lists in evals show a passing grade calibrated on agent or mixed labels, not on human ones", () => {
    const text = (basis: "human" | "mixed" | "agent") =>
      runLines(
        runView(
          run,
          results,
          () => true,
          () => basis,
        ),
      ).join("\n");
    expect(text("agent")).toContain(
      "covers-request: pass (calibrated on agent labels)",
    );
    expect(text("mixed")).toContain(
      "covers-request: pass (calibrated on agent and human labels)",
    );
    expect(text("human")).not.toContain("covers-request: pass");
  });
});

describe("calibratedBy over HTTP", () => {
  const TOKEN = "test-token";
  const BASE = "http://127.0.0.1:7777";
  const agentsDir = AGENTS;

  let root: string;
  let store: SqliteDatabase;
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "evals-calibrated-by-"));
    store = new SqliteDatabase(join(root, "agents.db"));
    // A second connection to the same file seeds tasks.
    db = openDatabase(join(root, "agents.db"));
    // `researcher` is scored by the writer profile, which has judge dimensions.
    agentCalibrated(db, store, "researcher");
  });
  afterEach(() => {
    db.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function get<T>(path: string): Promise<T> {
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir,
      token: TOKEN,
      port: 7777,
      ...prolog(agentsDir),
    });
    const res = await app.request(`${BASE}${path}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  }

  it("is on the judge tiles of GET /api/evals/scorecards", async () => {
    const view = await get<ScorecardsView>(
      "/api/evals/scorecards?target=researcher",
    );
    expect(view.scorecards[0]?.total.judged?.["covers-request"]).toMatchObject({
      calibrated: true,
      calibratedBy: "agent",
    });
  });

  it("is on the judge grades of GET /api/evals/runs/:id", async () => {
    store.evalRuns.create(run);
    for (const [i, r] of results.entries()) {
      store.evalRuns.addResult({
        judgeModel: null,
        ...r,
        id: `er_run_${i}`,
        runId: run.id,
        createdAt: run.startedAt,
        resultHash: null,
      });
    }
    const view = await get<EvalRunView>("/api/evals/runs/e_1");
    expect(view.cases[0]?.trials[0]?.grades[0]).toMatchObject({
      calibrated: true,
      calibratedBy: "agent",
    });
  });
});
