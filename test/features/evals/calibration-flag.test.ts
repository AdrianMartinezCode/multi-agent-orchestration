// The calibration flag on judge-graded dimensions (ADR 0162 §5, E3 spec piece 5):
// scorecard tiles of the weekly sample and the grades of a run view. An
// uncalibrated judge is shown with a flag, never hidden.
import { describe, expect, it } from "vitest";
import {
  runLines,
  scorecardLines,
} from "../../../src/features/evals/app/render.ts";
import {
  buildScorecard,
  scorecardFor,
} from "../../../src/features/evals/app/scorecard.ts";
import type { Profile } from "../../../src/features/evals/domain/profile.ts";
import {
  type RunRecord,
  runView,
} from "../../../src/features/evals/domain/run-view.ts";
import type { SampledGrade } from "../../../src/features/evals/ports/store.ts";

const profile: Profile = {
  name: "writer",
  description: "writer",
  scorecard: ["success"],
  dimensions: [
    {
      name: "covers",
      grader: "judge",
      rubric: "covers-request",
      value: "rate",
    },
    { name: "format", grader: "code", check: "state", value: "rate" },
  ],
  rubrics: ["covers-request"],
};

const grade = (
  taskId: string,
  verdict: SampledGrade["verdict"],
  createdAt = "2026-12-15T10:00:00.000Z",
): SampledGrade => ({
  taskId,
  taskCreatedAt: createdAt,
  dimension: "covers",
  grader: "judge:covers-request@abc1234",
  judgeModel: "groq-oss",
  verdict,
});

const grades = [
  grade("a", "pass"),
  grade("b", "pass"),
  grade("c", "fail"),
  grade("d", "unknown"),
  grade("e", "pass", "2026-12-22T10:00:00.000Z"),
];

describe("scorecard tiles of the weekly sample", () => {
  it("has a tile per judge dimension with a Wilson interval, counting pass and fail only", () => {
    const card = buildScorecard("writer", profile, [], [], {
      grades,
      calibrated: () => false,
    });
    const tile = card.total.judged?.covers;
    expect(tile).toMatchObject({
      rubric: "covers-request",
      n: 4,
      pass: 3,
      calibrated: false,
    });
    expect(tile?.low).not.toBeNull();
    expect(Object.keys(card.total.judged ?? {})).toEqual(["covers"]);
  });

  it("buckets the tile by the week of the task", () => {
    const card = buildScorecard("writer", profile, [], [], {
      grades,
      calibrated: () => false,
    });
    expect(card.weeks.map((w) => [w.week, w.judged?.covers?.n])).toEqual([
      ["2026-12-14", 3],
      ["2026-12-21", 1],
    ]);
  });

  it("is calibrated when the judge of every counted grade is", () => {
    const seen: string[] = [];
    const card = buildScorecard("writer", profile, [], [], {
      grades,
      calibrated: (rubric, sha, model) => {
        seen.push([rubric, sha, model].join("/"));
        return true;
      },
    });
    expect(card.total.judged?.covers?.calibrated).toBe(true);
    expect(seen).toContain("covers-request/abc1234/groq-oss");
  });

  it("shows an empty uncalibrated tile when nothing was judged", () => {
    const card = buildScorecard("writer", profile, [], [], {
      grades: [],
      calibrated: () => true,
    });
    expect(card.total.judged?.covers).toMatchObject({
      n: 0,
      calibrated: false,
    });
  });

  it("is not there for a profile without judge dimensions or without the sample", () => {
    const plain: Profile = { ...profile, dimensions: [] };
    expect(
      buildScorecard("writer", plain, [], [], {
        grades,
        calibrated: () => true,
      }).total.judged,
    ).toBeUndefined();
    expect(buildScorecard("writer", profile, []).total.judged).toBeUndefined();
  });

  it("reads the grades and the calibration from the store: unlabelled is uncalibrated", () => {
    const store = {
      scorecardFacts: () => [],
      sampledGrades: () => grades,
      labels: () => [],
      judgedItems: () => [],
    };
    const card = scorecardFor(store, "writer", profile);
    expect(card.total.judged?.covers).toMatchObject({
      n: 4,
      calibrated: false,
    });
  });

  it("prints (uncalibrated) beside an uncalibrated tile", () => {
    const lines = (calibrated: boolean) =>
      scorecardLines(
        buildScorecard("writer", profile, [], [], {
          grades,
          calibrated: () => calibrated,
        }),
      ).filter((l) => l.includes("covers"));
    expect(lines(false)[0]).toContain("(uncalibrated)");
    expect(lines(true)[0]).not.toContain("uncalibrated");
  });
});

describe("run view grades", () => {
  const run: RunRecord = {
    id: "e_1",
    target: "writer",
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
  const row = (
    dimension: string,
    grader: string,
    judgeModel: string | null = null,
  ) => ({
    caseId: "summary",
    trial: 1,
    taskId: "t_1",
    dimension,
    verdict: "pass" as const,
    value: null,
    grader,
    reason: "ok",
    judgeModel,
  });
  const results = [
    row("success", "code:state"),
    row("covers-request", "judge:covers-request@abc1234", "groq-oss"),
    { ...row("trial", "runner"), value: 0 },
  ];

  it("marks a judge grade with calibrated, and leaves code grades alone", () => {
    const view = runView(run, results, () => false);
    const grades = view.cases[0]?.trials[0]?.grades ?? [];
    expect(grades.find((g) => g.dim === "success")).not.toHaveProperty(
      "calibrated",
    );
    expect(grades.find((g) => g.dim === "covers-request")?.calibrated).toBe(
      false,
    );
  });

  it("asks about the grader's rubric, version and the model that answered", () => {
    const asked: string[] = [];
    runView(run, results, (rubric, sha, model) => {
      asked.push([rubric, sha, model].join("/"));
      return true;
    });
    expect(asked).toEqual(["covers-request/abc1234/groq-oss"]);
    const view = runView(run, results, () => true);
    expect(view.cases[0]?.trials[0]?.grades[1]?.calibrated).toBe(true);
  });

  it("is uncalibrated when no calibration is known", () => {
    const view = runView(run, results);
    expect(view.cases[0]?.trials[0]?.grades[1]?.calibrated).toBe(false);
  });

  it("prints (uncalibrated) next to a judge grade in evals show", () => {
    const text = runLines(runView(run, results, () => false)).join("\n");
    expect(text).toContain("covers-request: pass (uncalibrated)");
    expect(
      runLines(runView(run, results, () => true)).join("\n"),
    ).not.toContain("uncalibrated");
  });
});
