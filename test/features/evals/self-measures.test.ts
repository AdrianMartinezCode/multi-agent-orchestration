// The evals team's self-measures (ADR 0162 §7): proposals confirmed, judge
// agreement, findings that became cases, spend per ISO week.
import { describe, expect, it } from "vitest";
import { readSelfMeasures } from "../../../src/features/evals/app/self-measures.ts";
import {
  isoWeek,
  selfMeasures,
} from "../../../src/features/evals/domain/self-measures.ts";

const calibration = (n: number, kappa: number | null) =>
  ({
    rubric: "overall",
    rubricSha: "abc",
    judgeModel: "m",
    n,
    kappa,
  }) as never;

describe("selfMeasures", () => {
  it("given 3 confirmed and 1 refuted, then 0.75 with a Wilson interval", () => {
    const m = selfMeasures({
      proposals: [
        { status: "confirmed" },
        { status: "confirmed" },
        { status: "confirmed" },
        { status: "refuted" },
        { status: "approved" },
      ],
      calibration: [],
      findings: [],
      caseSources: [],
      runCosts: [],
    });
    expect(m.proposals).toMatchObject({
      confirmed: 3,
      refuted: 1,
      share: 0.75,
    });
    expect(m.proposals.interval?.low).toBeCloseTo(0.3, 1);
    expect(m.proposals.interval?.high).toBeCloseTo(0.95, 1);
  });

  it("has no share before any proposal is decided", () => {
    const m = selfMeasures({
      proposals: [{ status: "approved" }],
      calibration: [],
      findings: [],
      caseSources: [],
      runCosts: [],
    });
    expect(m.proposals).toMatchObject({ share: null, interval: null });
  });

  it("passes the kappa and n of each judge through", () => {
    const m = selfMeasures({
      proposals: [],
      calibration: [calibration(30, 0.62), calibration(4, null)],
      findings: [],
      caseSources: [],
      runCosts: [],
    });
    expect(m.judge.map((j) => [j.n, j.kappa])).toEqual([
      [30, 0.62],
      [4, null],
    ]);
  });

  it("counts the findings whose task is the source of a case", () => {
    const m = selfMeasures({
      proposals: [],
      calibration: [],
      findings: [
        { taskId: "t_1" },
        { taskId: "t_1" },
        { taskId: "t_2" },
        { taskId: "t_3" },
      ],
      caseSources: ["t_1", "t_3", "t_9"],
      runCosts: [],
    });
    expect(m.findings).toEqual({ total: 4, becameCases: 3 });
  });

  it("adds the spend of the runs of each ISO week", () => {
    const m = selfMeasures({
      proposals: [],
      calibration: [],
      findings: [],
      caseSources: [],
      runCosts: [
        { startedAt: "2026-12-14T09:00:00.000Z", costUsd: 1 }, // Monday, week 51
        { startedAt: "2026-12-20T23:00:00.000Z", costUsd: 2 }, // Sunday, week 51
        { startedAt: "2026-12-21T01:00:00.000Z", costUsd: 4 }, // Monday, week 52
      ],
    });
    expect(m.spend).toEqual([
      { week: "2026-W51", costUsd: 3 },
      { week: "2026-W52", costUsd: 4 },
    ]);
  });
});

describe("isoWeek", () => {
  it("puts the first days of January in the last week of the year before", () => {
    expect(isoWeek("2021-01-03T10:00:00.000Z")).toBe("2020-W53");
    expect(isoWeek("2026-12-31T10:00:00.000Z")).toBe("2026-W53");
    expect(isoWeek("2027-01-04T10:00:00.000Z")).toBe("2027-W01");
  });
});

describe("readSelfMeasures", () => {
  it("reads proposals, findings, calibration, cases and spend from the store", () => {
    const store = {
      listProposals: () => [
        { status: "confirmed", createdAt: "2026-12-19T10:00:00.000Z" },
        { status: "refuted", createdAt: "2026-12-01T10:00:00.000Z" },
      ],
      findings: () => [{ taskId: "t_1" }],
      runCosts: () => [{ startedAt: "2026-12-19T10:00:00.000Z", costUsd: 2 }],
      labels: () => [],
      judgedItems: () => [],
    } as never;
    const m = readSelfMeasures(
      { store, cases: () => [{ source: "t_1" }, {}] },
      { since: "2026-12-10T00:00:00.000Z" },
    );
    expect(m.proposals).toMatchObject({ confirmed: 1, refuted: 0, share: 1 });
    expect(m.findings).toEqual({ total: 1, becameCases: 1 });
    expect(m.spend).toEqual([{ week: "2026-W51", costUsd: 2 }]);
    expect(m.judge).toEqual([]);
  });
});
