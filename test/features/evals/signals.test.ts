// The daily signal check (ADR 0173, E7 §8). The pure finder first: what in the
// scorecards, the recent tasks and the latest runs makes a signal.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import { startSignalCheck } from "../../../src/features/evals/adapters/in/timer/signal-check.ts";
import { CheckSignalsCommand } from "../../../src/features/evals/commands/check-signals/check-signals.command.ts";
import { CheckSignalsUseCase } from "../../../src/features/evals/commands/check-signals/check-signals.use-case.ts";
import type { EvalResult } from "../../../src/features/evals/domain/model/eval-result.ts";
import type { EvalRun } from "../../../src/features/evals/domain/model/eval-run.ts";
import type {
  Scorecard,
  ScorecardWeek,
} from "../../../src/features/evals/domain/model/scorecard.ts";
import type { ScorecardFact } from "../../../src/features/evals/domain/model/scorecard-fact.ts";
import {
  findSignals,
  INVESTIGATIONS_PER_DAY,
  type RunOutcome,
  type SignalInput,
} from "../../../src/features/evals/domain/model/signal.ts";
import { wilson } from "../../../src/features/evals/domain/model/stats.ts";
import { AGENTS } from "../../definitions.ts";
import { fsProject } from "../../support/agents.ts";
import { evalsFeatures } from "../../support/evals.ts";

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

  it.each([
    ["with no verdicts (n 0)", { verified: rate(0, 0) }],
    ["without verified", {}],
  ])("is quiet for a last full week %s", (_, last) => {
    const weeks = [
      ...PRIOR.map((w) => ({ ...week(w), verified: rate(9, 10) })),
      { ...week(LAST), ...last },
    ];
    expect(
      findSignals(input({ scorecards: [card("builder", weeks)] })),
    ).toEqual([]);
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
describe("the signal check: dedupe and the daily cap", () => {
  let dir: string;
  let store: SqliteDatabase;
  let now: number;
  let n: number;
  const evalsOf = () =>
    evalsFeatures({
      store,
      project: fsProject(AGENTS),
      clock: { now: () => now },
      ids: {
        ...systemIds,
        taskId: () => `t_inv${++n}`,
        uuid: () => `u${++n}`,
      },
    }).evals;
  const check = () => evalsOf().scorecards.checkSignals;

  /** What there is to see of a target: a case that flips in `run`, or else a stalled task. */
  type Seen = { target: string; run?: string };
  const flip = (target: string, run = "r2"): Seen => ({ target, run });
  const stall = (target: string): Seen => ({ target });

  const evalRun = (id: string, target: string, at: string): EvalRun => ({
    id,
    target,
    suite: "regression",
    kind: "regression",
    gitSha: null,
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "human",
    startedAt: at,
    endedAt: at,
    pid: null,
    host: null,
  });
  /** The one result of a run: slugify passes in `r1` and fails in any other. */
  const resultsOf = (runId: string): EvalResult[] => [
    {
      id: `er_${runId}`,
      runId,
      caseId: "slugify",
      trial: 1,
      taskId: "t_trial",
      dimension: "trial",
      verdict: runId.startsWith("r1:") ? "pass" : "fail",
      value: 0,
      grader: "runner",
      reason: null,
      createdAt: "2026-12-18T10:00:00.000Z",
      judgeModel: null,
      resultHash: null,
    },
  ];

  /**
   * One check at `at` whose readers show `seen` and nothing else, over the
   * real reports inbox and open-report.
   */
  const report = (seen: Seen[], at: number) => {
    const flips = seen.filter((s) => s.run !== undefined);
    const stalls = seen.filter((s) => s.run === undefined);
    const hourAgo = new Date(at - 3_600_000).toISOString();
    return new CheckSignalsUseCase(
      {
        execute: () => ({
          since: null,
          bucket: "week",
          errors: [],
          scorecards: stalls.map((s) => card(s.target, [])),
        }),
      },
      {
        evalTaskIds: () => [],
        facts: () => [fact("t_stall", { stalls: 1, createdAt: hourAgo })],
      },
      {
        list: () =>
          flips.flatMap((s) => [
            evalRun(`${s.run}:${s.target}`, s.target, hourAgo),
            evalRun(`r1:${s.target}`, s.target, hourAgo),
          ]),
        results: resultsOf,
      },
      store.evalReports,
      evalsOf().reports.openReport,
    ).execute(new CheckSignalsCommand(at));
  };
  /** The task a stall is about, which open-report looks for. */
  const stalledTask = () => {
    const db = openDatabase(join(dir, "agents.db"));
    db.prepare(
      `INSERT INTO tasks (id, agent, requested_by, thread, input, state, created_at, updated_at)
       VALUES ('t_stall', 'builder', 'human', 'task:t_stall', 'do it', 'completed', @at, @at)`,
    ).run({ at: "2026-12-17T10:00:00.000Z" });
    db.close();
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "signals-"));
    store = new SqliteDatabase(join(dir, "agents.db"));
    now = Date.parse("2026-12-19T10:00:00.000Z");
    n = 0;
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const rows = () => store.evalReports.list({});

  it("gives every target's facts query the eval tasks, listed before the loop", () => {
    const listed = vi.spyOn(store.scorecardFacts, "evalTaskIds");
    const facts = vi.spyOn(store.scorecardFacts, "facts");
    check().execute(new CheckSignalsCommand(now));
    const targets = new Set(facts.mock.calls.map(([scope]) => scope.id));
    expect(targets.size).toBeGreaterThan(1);
    // Every target is asked twice: by the scorecards and by the loop over them.
    expect(facts.mock.calls).toHaveLength(2 * targets.size);
    // Once in the scorecards view, once for the loop over its targets.
    expect(listed).toHaveBeenCalledTimes(2);
    expect(facts.mock.calls.filter(([, , ids]) => !ids)).toEqual([]);
  });

  it("blames a failed review on the builder's verified rate, not the architect's", () => {
    const db = openDatabase(join(dir, "agents.db"));
    const insert = db.prepare(
      `INSERT INTO tasks (id, agent, requested_by, parent_task_id, thread, input,
                          state, result, created_at, updated_at)
       VALUES (@id, @agent, 'human', @parent, 'task:' || @id, 'do it', 'completed',
               @result, @at, @at)`,
    );
    let minute = 0;
    const add = (
      id: string,
      agent: string,
      week: string,
      parent: string | null = null,
      result: string | null = null,
    ) => {
      const at = new Date(
        Date.parse(`${week}T10:00:00.000Z`) + 60_000 * minute++,
      ).toISOString();
      insert.run({ id, agent, parent, result, at });
    };
    for (const week of [...PRIOR, LAST]) {
      const verdict =
        week === LAST ? "Verdict: fail\n- [blocking] x" : "Verdict: pass";
      for (let i = 0; i < 3; i++) {
        const p = `t_p${week}_${i}`;
        add(p, "lead", week);
        add(`t_a${week}_${i}`, "architect", week, p);
        add(`t_b${week}_${i}`, "builder", week, p);
        add(`t_r${week}_${i}`, "reviewer", week, p, verdict);
      }
    }
    db.close();

    const keys = check()
      .execute(new CheckSignalsCommand(now))
      .map((r) => r.signal ?? "");
    expect(keys.filter((k) => k.startsWith("dim:builder:verified"))).toEqual([
      `dim:builder:verified:${LAST}`,
    ]);
    expect(keys.filter((k) => k.startsWith("dim:architect:verified"))).toEqual(
      [],
    );
  });

  it("opens a system report with the signal key, and a regression one starts an investigation", () => {
    const made = report([flip("builder")], now);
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
    stalledTask();
    const made = report([stall("builder")], now);
    expect(made[0]).toMatchObject({ status: "open", investigationTask: null });
    expect(store.tasks.get("t_inv1")).toBeFalsy();
  });

  it("does not report a signal again within 7 days, and does after", () => {
    const signal = flip("builder");
    expect(report([signal], now)).toHaveLength(1);
    expect(report([signal], now)).toHaveLength(0);
    now += 6 * 86_400_000;
    expect(report([signal], now)).toHaveLength(0);
    now += 2 * 86_400_000;
    expect(report([signal], now)).toHaveLength(1);
    expect(rows()).toHaveLength(2);
  });

  it("starts at most 3 investigations a UTC day; later signals are open reports", () => {
    expect(INVESTIGATIONS_PER_DAY).toBe(3);
    const targets = ["builder", "reviewer", "planner", "debugger"];
    const made = report(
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
    report(
      ["builder", "reviewer", "planner"].map((t) => flip(t)),
      now,
    );
    now += 3_600_000;
    const later = report([flip("debugger")], now);
    expect(later[0]?.status).toBe("open");
    // Past UTC midnight the cap is a new day's.
    now = Date.parse("2026-12-20T00:30:00.000Z");
    const next = report([flip("researcher", "r3")], now);
    expect(next[0]?.status).toBe("investigating");
  });

  it("skips a signal for a target the definitions do not know", () => {
    expect(report([flip("nobody")], now)).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("joins an open investigation instead of starting another", () => {
    stalledTask();
    report([flip("builder")], now);
    now += 3_600_000;
    const joined = report([stall("builder")], now);
    expect(joined[0]).toMatchObject({ status: "investigating" });
    expect(joined[0]?.investigationTask).toBe(rows()[1]?.investigationTask);
  });

  it("startSignalCheck ticks every hour and checks on the first tick of a UTC day only", () => {
    now = Date.parse("2026-12-19T01:00:00.000Z");
    let every = 0;
    let tick = () => {};
    const reads = vi.spyOn(store.evalRuns, "list");
    startSignalCheck(check(), {
      now: () => now,
      every: (ms: number, fn: () => void) => {
        every = ms;
        tick = fn;
        return () => {};
      },
    });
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
