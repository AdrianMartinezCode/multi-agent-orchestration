// The daily signal check (ADR 0173, E7 §8). The pure finder first: what in the
// scorecards, the recent tasks and the latest runs makes a signal.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../../../src/adapters/definitions/definitions.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import type { TaskServiceDeps } from "../../../src/core/app/task-service.ts";
import {
  readSignalInput,
  reportSignals,
  startSignalCheck,
} from "../../../src/features/evals/adapters/signal-check.ts";
import {
  findSignals,
  INVESTIGATIONS_PER_DAY,
  type RunOutcome,
  type Signal,
  type SignalInput,
} from "../../../src/features/evals/app/signals.ts";
import type {
  Scorecard,
  ScorecardWeek,
} from "../../../src/features/evals/domain/scorecard.ts";
import { wilson } from "../../../src/features/evals/domain/stats.ts";
import type { ScorecardFact } from "../../../src/features/evals/ports/store.ts";

// Saturday of the week of Monday 2026-12-14; the last full week is 2026-12-07.
const NOW = Date.parse("2026-12-19T10:00:00.000Z");
const LAST = "2026-12-07";
const PRIOR = ["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];

const rate = (pass: number, n: number) => ({
  n,
  pass,
  rate: n === 0 ? null : pass / n,
  low: null,
  high: null,
});

const week = (w: string, success?: [number, number]): ScorecardWeek => ({
  week: w,
  tasks: success?.[1] ?? 0,
  canceled: 0,
  ...(success && { success: { ...rate(...success), failed: 0 } }),
});

const card = (target: string, weeks: ScorecardWeek[]): Scorecard => ({
  target,
  profile: "default",
  dimensions: ["success"],
  total: week("all"),
  weeks,
  versions: [],
});

const input = (over: Partial<SignalInput> = {}): SignalInput => ({
  nowMs: NOW,
  scorecards: [],
  recent: [],
  runs: [],
  ...over,
});

describe("dimension drop", () => {
  const steady = PRIOR.map((w) => week(w, [9, 10]));

  it("flags the last full week under the pooled Wilson low of the four before it", () => {
    const low = wilson(36, 40)?.low as number;
    expect(low).toBeGreaterThan(0.76);
    const found = findSignals(
      input({
        scorecards: [card("builder", [...steady, week(LAST, [6, 10])])],
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: `dim:builder:success:${LAST}`,
      target: "builder",
      kind: "suspicious",
      tasks: [],
    });
    expect(found[0]?.what).toContain("6 of 10");
    expect(found[0]?.what).toContain("36 of 40");
  });

  it("is quiet when the week is under the pooled mean but over the pooled low", () => {
    // 8 of 10 is under the mean of 0.9 but over the Wilson low of 36 of 40.
    expect(8 / 10).toBeGreaterThan(wilson(36, 40)?.low as number);
    expect(
      findSignals(
        input({
          scorecards: [card("builder", [...steady, week(LAST, [8, 10])])],
        }),
      ),
    ).toEqual([]);
  });

  it("pools the four weeks, so one weak week among them does not hide the drop", () => {
    const weeks = [
      week(PRIOR[0] as string, [1, 10]),
      ...PRIOR.slice(1).map((w) => week(w, [10, 10])),
      week(LAST, [6, 10]),
    ];
    // Pooled 31 of 40 has a low near 0.625, so 6 of 10 is under it.
    expect(wilson(31, 40)?.low as number).toBeGreaterThan(0.6);
    const found = findSignals(input({ scorecards: [card("builder", weeks)] }));
    expect(found.map((s) => s.key)).toEqual([`dim:builder:success:${LAST}`]);
  });

  it("ignores the current week, weeks older than four, a thin week and a thin pool", () => {
    const cases: ScorecardWeek[][] = [
      // the current week (Monday 2026-12-14) is not a full week
      [...steady, week("2026-12-14", [0, 10])],
      // five weeks back is outside the pool: the pool is only 5 tasks
      [
        week("2026-11-02", [10, 10]),
        week(PRIOR[3] as string, [5, 5]),
        week(LAST, [0, 10]),
      ],
      // the last week has only 2 tasks
      [...steady, week(LAST, [0, 2])],
    ];
    for (const weeks of cases) {
      expect(
        findSignals(input({ scorecards: [card("builder", weeks)] })),
      ).toEqual([]);
    }
  });

  it("reads a calibrated judge tile and leaves an uncalibrated one out", () => {
    const tiled = (calibrated: boolean): ScorecardWeek[] => [
      ...PRIOR.map((w) => ({
        ...week(w),
        judged: {
          quality: { ...rate(9, 10), rubric: "quality", calibrated },
        },
      })),
      {
        ...week(LAST),
        judged: { quality: { ...rate(5, 10), rubric: "quality", calibrated } },
      },
    ];
    const hit = findSignals(
      input({ scorecards: [card("builder", tiled(true))] }),
    );
    expect(hit.map((s) => s.key)).toEqual([
      `dim:builder:judge:quality:${LAST}`,
    ]);
    expect(
      findSignals(input({ scorecards: [card("builder", tiled(false))] })),
    ).toEqual([]);
  });
});

describe("regression flip", () => {
  const run = (
    runId: string,
    cases: RunOutcome["cases"],
    endedAt: string | null = "2026-12-18T10:00:00.000Z",
  ): RunOutcome => ({ target: "builder", runId, endedAt, cases });

  it("flags a case that passed in the previous finished run and fails in the latest", () => {
    const found = findSignals(
      input({
        runs: [
          run("r2", [
            { caseId: "slugify", passAt1: 0 },
            { caseId: "tests-first", passAt1: 1 },
            { caseId: "was-failing", passAt1: 0 },
          ]),
          run("r1", [
            { caseId: "slugify", passAt1: 1 },
            { caseId: "tests-first", passAt1: 1 },
            { caseId: "was-failing", passAt1: 0 },
          ]),
        ],
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: "flip:slugify:r2",
      target: "builder",
      kind: "regression",
      tasks: [],
    });
    expect(found[0]?.what).toContain("r1");
  });

  it("counts a partly failing case as failing, and a skipped one as nothing", () => {
    const found = findSignals(
      input({
        runs: [
          run("r2", [
            { caseId: "flaky", passAt1: 2 / 3 },
            { caseId: "skipped", passAt1: null },
          ]),
          run("r1", [
            { caseId: "flaky", passAt1: 1 },
            { caseId: "skipped", passAt1: 1 },
          ]),
        ],
      }),
    );
    expect(found.map((s) => s.key)).toEqual(["flip:flaky:r2"]);
  });

  it("needs two runs, and a latest run that ended in the last 7 days", () => {
    const bad = [{ caseId: "slugify", passAt1: 0 }];
    const good = [{ caseId: "slugify", passAt1: 1 }];
    expect(findSignals(input({ runs: [run("r2", bad)] }))).toEqual([]);
    expect(
      findSignals(
        input({
          runs: [run("r2", bad, "2026-12-01T10:00:00.000Z"), run("r1", good)],
        }),
      ),
    ).toEqual([]);
    expect(
      findSignals(input({ runs: [run("r2", bad, null), run("r1", good)] })),
    ).toEqual([]);
  });

  it("compares each target's own two latest runs", () => {
    const other = (runId: string, passAt1: number): RunOutcome => ({
      target: "reviewer",
      runId,
      endedAt: "2026-12-18T10:00:00.000Z",
      cases: [{ caseId: "slugify", passAt1 }],
    });
    // builder's latest run passes while reviewer's falls: only reviewer flips.
    const found = findSignals(
      input({
        runs: [
          run("b2", [{ caseId: "slugify", passAt1: 1 }]),
          other("r2", 0),
          run("b1", [{ caseId: "slugify", passAt1: 1 }]),
          other("r1", 1),
        ],
      }),
    );
    expect(found.map((s) => [s.target, s.key])).toEqual([
      ["reviewer", "flip:slugify:r2"],
    ]);
  });
});

describe("bad ratings, timeouts and stalls", () => {
  const fact = (
    id: string,
    over: Partial<ScorecardFact> = {},
  ): ScorecardFact => ({
    id,
    agent: "builder",
    state: "completed",
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T11:00:00.000Z",
    costUsd: 0,
    rating: null,
    autoRating: null,
    check: null,
    denials: 0,
    timeouts: 0,
    stalls: 0,
    retries: 0,
    turns: 1,
    toolCalls: 0,
    treeSize: 1,
    depthSum: 0,
    maxDepth: 0,
    rework: 0,
    questions: 0,
    approvals: 0,
    ...over,
  });
  const recent = (...facts: ScorecardFact[]) => [{ target: "builder", facts }];

  it("flags two bad ratings in 7 days with a key of the week of the newest", () => {
    const found = findSignals(
      input({
        recent: recent(
          fact("t1", { rating: "bad", createdAt: "2026-12-13T23:00:00.000Z" }),
          fact("t2", { rating: "bad", createdAt: "2026-12-15T08:00:00.000Z" }),
          fact("t3", { rating: "good" }),
        ),
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: "bad:builder:2026-12-14",
      kind: "suspicious",
      tasks: ["t1", "t2"],
    });
  });

  it("is quiet for one bad rating, and for bad ratings older than 7 days", () => {
    expect(
      findSignals(input({ recent: recent(fact("t1", { rating: "bad" })) })),
    ).toEqual([]);
    const old = "2026-12-01T10:00:00.000Z";
    expect(
      findSignals(
        input({
          recent: recent(
            fact("t1", { rating: "bad", createdAt: old }),
            fact("t2", { rating: "bad", createdAt: old }),
          ),
        }),
      ),
    ).toEqual([]);
  });

  it("flags a task with two timeouts, or with a stall, once per target and week", () => {
    const found = findSignals(
      input({
        recent: recent(
          fact("t1", { timeouts: 2 }),
          fact("t2", { stalls: 1 }),
          fact("t3", { timeouts: 1 }),
        ),
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      key: "stall:builder:2026-12-14",
      kind: "suspicious",
      tasks: ["t1", "t2"],
    });
  });

  it("is quiet for one timeout alone", () => {
    expect(
      findSignals(input({ recent: recent(fact("t1", { timeouts: 1 })) })),
    ).toEqual([]);
  });

  it("keeps targets apart in the key", () => {
    const found = findSignals(
      input({
        recent: [
          { target: "builder", facts: [fact("t1", { stalls: 1 })] },
          { target: "reviewer", facts: [fact("t2", { stalls: 1 })] },
        ],
      }),
    );
    expect(found.map((s) => s.key)).toEqual([
      "stall:builder:2026-12-14",
      "stall:reviewer:2026-12-14",
    ]);
  });
});

// Acting on signals: a temp database, the real agents, a clock that is moved by hand.
describe("reportSignals: dedupe and the daily cap", () => {
  const AGENTS = join(import.meta.dirname, "..", "..", "..", "agents");
  let dir: string;
  let store: SqliteStore;
  let now: number;
  let n: number;
  const deps = () =>
    ({
      store,
      definitions: fsDefinitions(AGENTS),
      ids: { taskId: () => `t_inv${++n}`, uuid: () => `u${++n}` },
      events: { emit: () => {} },
      clock: { now: () => now, every: () => () => {} },
    }) as unknown as TaskServiceDeps;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "signals-"));
    store = new SqliteStore(join(dir, "agents.db"));
    now = Date.parse("2026-12-19T10:00:00.000Z");
    n = 0;
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const flip = (target: string, run = "r2"): Signal => ({
    key: `flip:slugify:${run}:${target}`,
    target,
    kind: "regression",
    tasks: [],
    what: `Case slugify of ${target} fails in ${run}.`,
    expected: "It passes.",
  });
  const doubt = (target: string, key: string): Signal => ({
    key,
    target,
    kind: "suspicious",
    tasks: [],
    what: `A doubt about ${target}.`,
    expected: "Nothing.",
  });
  const rows = () => store.evals.reports({});

  it("gives every target's facts query the eval tasks, listed before the loop", () => {
    const listed = vi.spyOn(store.evals, "evalTaskIds");
    const facts = vi.spyOn(store.evals, "scorecardFacts");
    const input = readSignalInput(deps(), now);
    expect(input.recent.length).toBeGreaterThan(1);
    // Once in the scorecards view, once for the loop over its targets.
    expect(listed).toHaveBeenCalledTimes(2);
    expect(facts.mock.calls.filter(([, , ids]) => !ids)).toEqual([]);
  });

  it("opens a system report with the signal key, and a regression one starts an investigation", () => {
    const made = reportSignals(deps(), [flip("builder")], now);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({
      reporter: "system",
      signal: "flip:slugify:r2:builder",
      kind: "regression",
      status: "investigating",
      fromTask: null,
      replyThread: null,
    });
    expect(store.tasks.get(made[0]?.investigationTask as string)).toMatchObject(
      { agent: "eval-lead", requestedBy: "human", budgetUsd: 3 },
    );
  });

  it("records a suspicious signal on a quiet target as open and starts nothing", () => {
    const made = reportSignals(
      deps(),
      [doubt("builder", "bad:builder:w")],
      now,
    );
    expect(made[0]).toMatchObject({ status: "open", investigationTask: null });
    expect(store.tasks.get("t_inv1")).toBeFalsy();
  });

  it("does not report a signal again within 7 days, and does after", () => {
    const signal = doubt("builder", "stall:builder:w");
    expect(reportSignals(deps(), [signal], now)).toHaveLength(1);
    expect(reportSignals(deps(), [signal], now)).toHaveLength(0);
    now += 6 * 86_400_000;
    expect(reportSignals(deps(), [signal], now)).toHaveLength(0);
    now += 2 * 86_400_000;
    expect(reportSignals(deps(), [signal], now)).toHaveLength(1);
    expect(rows()).toHaveLength(2);
  });

  it("starts at most 3 investigations a UTC day; later signals are open reports", () => {
    expect(INVESTIGATIONS_PER_DAY).toBe(3);
    const targets = ["builder", "reviewer", "planner", "debugger"];
    const made = reportSignals(
      deps(),
      targets.map((t) => flip(t)),
      now,
    );
    expect(made.map((r) => r.status)).toEqual([
      "investigating",
      "investigating",
      "investigating",
      "open",
    ]);
    // The fourth is recorded, with the signal key, and waits for the weekly review.
    expect(made[3]).toMatchObject({
      target: "debugger",
      reporter: "system",
      investigationTask: null,
      signal: "flip:slugify:r2:debugger",
    });
    expect(rows()).toHaveLength(4);
    const started = [...Array(n)].flatMap((_, i) =>
      store.tasks.get(`t_inv${i + 1}`) ? [i] : [],
    );
    expect(started).toHaveLength(3);
  });

  it("keeps counting across calls the same day, and resets the next day", () => {
    reportSignals(
      deps(),
      ["builder", "reviewer", "planner"].map((t) => flip(t)),
      now,
    );
    now += 3_600_000;
    const later = reportSignals(deps(), [flip("debugger")], now);
    expect(later[0]?.status).toBe("open");
    // Past UTC midnight the cap is a new day's.
    now = Date.parse("2026-12-20T00:30:00.000Z");
    const next = reportSignals(deps(), [flip("researcher", "r3")], now);
    expect(next[0]?.status).toBe("investigating");
  });

  it("skips a signal for a target the definitions do not know", () => {
    expect(reportSignals(deps(), [flip("nobody")], now)).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("joins an open investigation instead of starting another", () => {
    reportSignals(deps(), [flip("builder")], now);
    now += 3_600_000;
    const joined = reportSignals(
      deps(),
      [doubt("builder", "stall:builder:w")],
      now,
    );
    expect(joined[0]).toMatchObject({ status: "investigating" });
    expect(joined[0]?.investigationTask).toBe(rows()[1]?.investigationTask);
  });

  it("startSignalCheck ticks every hour and checks on the first tick of a UTC day only", () => {
    now = Date.parse("2026-12-19T01:00:00.000Z");
    let every = 0;
    let tick = () => {};
    const reads = vi.spyOn(store.evals, "listRuns");
    startSignalCheck({
      ...deps(),
      clock: {
        now: () => now,
        every: (ms: number, fn: () => void) => {
          every = ms;
          tick = fn;
          return () => {};
        },
      },
    } as never);
    expect(every).toBe(3_600_000);
    tick();
    tick();
    now += 3_600_000;
    tick();
    expect(reads).toHaveBeenCalledTimes(1);
    now = Date.parse("2026-12-20T00:10:00.000Z");
    tick();
    tick();
    expect(reads).toHaveBeenCalledTimes(2);
  });
});
