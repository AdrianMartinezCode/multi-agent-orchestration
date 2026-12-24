// The daily signal check's finding part (ADR 0173, E7 §8): what in the numbers
// the evals feature already keeps looks wrong enough to open a report. Pure: the
// adapter reads the scorecards, the recent facts and the latest runs and acts on
// what this returns. The statistics are the scorecard's own (Wilson from
// domain/stats.ts, weeks from app/scorecard.ts); nothing here is new maths.
import type { Scorecard, ScorecardWeek } from "../domain/scorecard.ts";
import { wilson } from "../domain/stats.ts";
import type { ReportKind, ScorecardFact } from "../ports/store.ts";
import { weekOf } from "./scorecard.ts";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** A dimension's last full week is compared with the pooled weeks before it. */
export const POOL_WEEKS = 4;
/** Fewest scored tasks a week needs to count as a drop, and the pool needs to judge it against. */
export const MIN_WEEK_N = 3;
export const MIN_POOLED_N = 10;
/** Bad ratings within 7 days that make a signal. */
export const BAD_RATINGS = 2;
/** Timeouts on one task that make a signal (one stall is enough). */
export const TIMEOUTS = 2;
/** Investigations the check may start in one UTC day (ADR 0173 §8). */
export const INVESTIGATIONS_PER_DAY = 3;
/** A report from the same signal key inside this long is not made again. */
export const SIGNAL_WINDOW_MS = WEEK_MS;
/** Tasks a signal cites at most. */
const CITED = 5;

/** What the check found: one report to open, unless its key was reported lately. */
export type Signal = {
  /** `dim:TARGET:DIM:WEEK`, `flip:CASE:RUN`, `bad:TARGET:WEEK` or `stall:TARGET:WEEK`. */
  key: string;
  target: string;
  kind: ReportKind;
  /** Tasks that show it; none for a signal about a run or a rate. */
  tasks: string[];
  what: string;
  expected: string;
};

/** The trial roll-up of one case in a finished run: `passAt1` is 1 when every trial passed. */
export type RunCase = { caseId: string; passAt1: number | null };

/** A finished regression run, as far as the check reads it. */
export type RunOutcome = {
  target: string;
  runId: string;
  endedAt: string | null;
  cases: RunCase[];
};

export type SignalInput = {
  nowMs: number;
  /** Scorecards of every target, with weeks back to at least five before the current one. */
  scorecards: Scorecard[];
  /** The scored tasks of each target from the last 7 days. */
  recent: { target: string; facts: ScorecardFact[] }[];
  /** Finished regression runs, newest first. */
  runs: RunOutcome[];
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const isoWeek = (ms: number) => weekOf(new Date(ms).toISOString());

/** The Rate-shaped dimensions of a week, by name: the plain ones and the calibrated judge tiles. */
function ratesOf(w: ScorecardWeek): Map<string, { pass: number; n: number }> {
  const rates = new Map<string, { pass: number; n: number }>();
  for (const dim of ["success", "rating", "verified", "policy"] as const) {
    const r = w[dim];
    if (r) rates.set(dim, { pass: r.pass, n: r.n });
  }
  for (const [name, tile] of Object.entries(w.judged ?? {})) {
    if (tile.calibrated) rates.set(`judge:${name}`, tile);
  }
  return rates;
}

/**
 * A dimension whose last full week (the UTC week before this one) has a pass
 * rate under the Wilson low of the four weeks before it, pooled.
 */
function dimensionDrops(card: Scorecard, nowMs: number): Signal[] {
  const last = isoWeek(nowMs - WEEK_MS);
  const prior = new Set(
    Array.from({ length: POOL_WEEKS }, (_, i) =>
      isoWeek(nowMs - WEEK_MS * (i + 2)),
    ),
  );
  const lastWeek = card.weeks.find((w) => w.week === last);
  if (!lastWeek) return [];
  const before = card.weeks.filter((w) => prior.has(w.week));
  const out: Signal[] = [];
  for (const [dim, now] of ratesOf(lastWeek)) {
    if (now.n < MIN_WEEK_N) continue;
    const pooled = { pass: 0, n: 0 };
    for (const w of before) {
      const r = ratesOf(w).get(dim);
      if (!r) continue;
      pooled.pass += r.pass;
      pooled.n += r.n;
    }
    if (pooled.n < MIN_POOLED_N) continue;
    const low = wilson(pooled.pass, pooled.n)?.low;
    if (low === undefined || now.pass / now.n >= low) continue;
    out.push({
      key: `dim:${card.target}:${dim}:${last}`,
      target: card.target,
      kind: "suspicious",
      tasks: [],
      what: `The ${dim} rate of ${card.target} fell in the week of ${last}: ${now.pass} of ${now.n} (${pct(now.pass / now.n)}), under ${pct(low)}, the low end of the ${pooled.pass} of ${pooled.n} of the ${POOL_WEEKS} weeks before. See its scorecard.`,
      expected: `The ${dim} rate stays within the range of the weeks before.`,
    });
  }
  return out;
}

/** A regression case whose trials all passed in the run before and do not in the latest. */
function flips(runs: RunOutcome[], nowMs: number): Signal[] {
  const byTarget = new Map<string, RunOutcome[]>();
  for (const r of runs) {
    byTarget.set(r.target, [...(byTarget.get(r.target) ?? []), r]);
  }
  const out: Signal[] = [];
  for (const [target, [latest, previous]] of byTarget) {
    if (!latest || !previous) continue;
    // An old run is not news: its key would come round again once the window passes.
    const ended =
      latest.endedAt === null ? Number.NaN : Date.parse(latest.endedAt);
    if (!(ended >= nowMs - SIGNAL_WINDOW_MS)) continue;
    const passed = new Set(
      previous.cases.filter((c) => c.passAt1 === 1).map((c) => c.caseId),
    );
    for (const c of latest.cases) {
      if (c.passAt1 === null || c.passAt1 >= 1 || !passed.has(c.caseId))
        continue;
      out.push({
        key: `flip:${c.caseId}:${latest.runId}`,
        target,
        kind: "regression",
        tasks: [],
        what: `Regression case ${c.caseId} of ${target} passed in run ${previous.runId} and fails in run ${latest.runId} (pass@1 ${pct(c.passAt1)}).`,
        expected: `Case ${c.caseId} passes as it did in run ${previous.runId}.`,
      });
    }
  }
  return out;
}

const newest = (facts: ScorecardFact[]) =>
  facts
    .map((f) => f.createdAt)
    .sort()
    .at(-1) ?? "";

/** Two bad ratings, or a task with timeouts or a stall, on one target within 7 days. */
function recentTrouble(
  target: string,
  facts: ScorecardFact[],
  nowMs: number,
): Signal[] {
  const since = new Date(nowMs - WEEK_MS).toISOString();
  const mine = facts.filter((f) => f.createdAt >= since);
  const out: Signal[] = [];

  const bad = mine.filter((f) => f.rating === "bad");
  if (bad.length >= BAD_RATINGS) {
    // The week of the newest rating, so the same ratings keep one key as the days pass.
    out.push({
      key: `bad:${target}:${weekOf(newest(bad))}`,
      target,
      kind: "suspicious",
      tasks: bad.slice(0, CITED).map((f) => f.id),
      what: `${bad.length} tasks of ${target} were rated bad in the last 7 days.`,
      expected: "Tasks of this agent are rated good or mixed.",
    });
  }

  const stuck = mine.filter((f) => f.timeouts >= TIMEOUTS || f.stalls >= 1);
  if (stuck.length > 0) {
    out.push({
      key: `stall:${target}:${weekOf(newest(stuck))}`,
      target,
      kind: "suspicious",
      tasks: stuck.slice(0, CITED).map((f) => f.id),
      what: `${stuck.length} tasks of ${target} timed out ${TIMEOUTS} times or stalled in the last 7 days.`,
      expected: "Tasks finish without timeouts or stalls.",
    });
  }
  return out;
}

/** Every signal in `input`, each key once; the order is dimension drops, flips, then trouble. */
export function findSignals(input: SignalInput): Signal[] {
  const all = [
    ...input.scorecards.flatMap((c) => dimensionDrops(c, input.nowMs)),
    ...flips(input.runs, input.nowMs),
    ...input.recent.flatMap((r) =>
      recentTrouble(r.target, r.facts, input.nowMs),
    ),
  ];
  const seen = new Set<string>();
  return all.filter((s) => !seen.has(s.key) && seen.add(s.key));
}
