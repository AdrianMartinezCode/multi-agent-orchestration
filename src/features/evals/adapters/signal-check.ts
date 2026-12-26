// The daily signal check (ADR 0173, E7 §8): once per UTC day it reads the
// scorecards, the last week's tasks and the latest regression runs, and opens
// a `system` report for each signal app/signals.ts finds that was not reported
// in the last 7 days. The same openReport as every other trigger decides what
// a report starts; only a daily cap on the investigations is added here.
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { openReport } from "../app/reports.ts";
import { scopeOf } from "../app/scorecard.ts";
import {
  findSignals,
  INVESTIGATIONS_PER_DAY,
  type RunOutcome,
  SIGNAL_WINDOW_MS,
  type Signal,
  type SignalInput,
} from "../app/signals.ts";
import { scorecardsView } from "../app/view.ts";
import { runView } from "../domain/run-view.ts";
import type { ReportRecord } from "../ports/store.ts";
import type { VersionSource } from "../ports/versions.ts";
import { reportDepsFor } from "./reports.ts";
import { scorecardsInput } from "./scorecards.ts";

const HOUR = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
/** The scorecard weeks the check reads: the last full week and the four before it, with room. */
const HISTORY_MS = 6 * WEEK_MS;
/** The reporter of every report the check opens. */
export const SYSTEM_REPORTER = "system";

/** The check needs the store and definitions, the clock and what an investigation task is made from. */
export type SignalCheckDeps = Pick<
  TaskServiceDeps,
  "store" | "definitions" | "ids" | "events" | "clock"
>;

const NO_VERSIONS: VersionSource = { commits: () => [] };
const iso = (ms: number) => new Date(ms).toISOString();

/** What the finder reads, taken from the store at `nowMs`. */
export function readSignalInput(
  deps: SignalCheckDeps,
  nowMs: number,
): SignalInput {
  const store = deps.store.evals;
  const input = {
    ...scorecardsInput(deps.definitions, store),
    versions: NO_VERSIONS,
  };
  const { scorecards } = scorecardsView(input, {
    since: iso(nowMs - HISTORY_MS),
  });
  const weekAgo = iso(nowMs - WEEK_MS);
  const evalTasks = store.evalTaskIds();
  const recent = scorecards.map((c) => ({
    target: c.target,
    facts: store.scorecardFacts(scopeOf(c.target), weekAgo, evalTasks),
  }));
  // The two latest finished regression runs of each target, newest first.
  const taken = new Map<string, number>();
  const runs: RunOutcome[] = [];
  for (const run of store.listRuns()) {
    if (run.suite !== "regression" || run.status !== "completed") continue;
    const count = taken.get(run.target) ?? 0;
    if (count >= 2) continue;
    taken.set(run.target, count + 1);
    runs.push({
      target: run.target,
      runId: run.id,
      endedAt: run.endedAt,
      cases: runView(run, store.results(run.id)).cases.map((c) => ({
        caseId: c.caseId,
        passAt1: c.passAt1,
      })),
    });
  }
  return { nowMs, scorecards, recent, runs };
}

/**
 * Opens a system report for each signal not seen in the last 7 days. At most
 * `INVESTIGATIONS_PER_DAY` investigations are started by the check in one UTC
 * day; a report past the cap is still recorded, `open`, for the weekly review.
 * Returns the reports made, in order.
 */
export function reportSignals(
  deps: SignalCheckDeps,
  signals: Signal[],
  nowMs: number,
): ReportRecord[] {
  const store = deps.store.evals;
  const reportDeps = reportDepsFor(deps);
  const dayStart = iso(nowMs - (nowMs % DAY_MS));
  // What the check started today, counted from the reports so a restart keeps the count.
  const startedToday = new Set(
    store
      .reports({ reporter: SYSTEM_REPORTER })
      .filter((r) => r.investigationTask !== null && r.createdAt >= dayStart)
      .map((r) => r.investigationTask),
  );
  let left = INVESTIGATIONS_PER_DAY - startedToday.size;
  const made: ReportRecord[] = [];
  for (const signal of signals) {
    if (store.signalSeen(signal.key, iso(nowMs - SIGNAL_WINDOW_MS))) continue;
    const opened = openReport(
      {
        ...reportDeps,
        clock: { now: () => nowMs },
        startInvestigation(report) {
          if (left <= 0) {
            return {
              error: `the signal check starts at most ${INVESTIGATIONS_PER_DAY} investigations a day`,
            };
          }
          const started = reportDeps.startInvestigation(report);
          if ("taskId" in started) left--;
          return started;
        },
      },
      {
        target: signal.target,
        tasks: signal.tasks,
        kind: signal.kind,
        what: signal.what,
        expected: signal.expected,
        reporter: SYSTEM_REPORTER,
        signal: signal.key,
      },
    );
    // A target the definitions no longer know, or a task that went away, is skipped.
    if ("report" in opened) made.push(opened.report);
  }
  return made;
}

/** One check at `nowMs`: find the signals and report them. */
export function checkSignals(
  deps: SignalCheckDeps,
  nowMs: number = deps.clock.now(),
): ReportRecord[] {
  return reportSignals(deps, findSignals(readSignalInput(deps, nowMs)), nowMs);
}

/**
 * Looks at the clock every hour and runs the check the first time it sees a new
 * UTC day (like the watchdog, it does not keep the process alive). A server that
 * restarts the same day checks again; the dedupe keys make that harmless.
 * Returns the stop function.
 */
export function startSignalCheck(deps: SignalCheckDeps): () => void {
  let lastDay = "";
  return deps.clock.every(HOUR, () => {
    const now = deps.clock.now();
    const day = iso(now).slice(0, 10);
    if (day === lastDay) return;
    lastDay = day;
    try {
      checkSignals(deps, now);
    } catch (err) {
      process.stderr.write(`signal check: ${String(err)}\n`);
    }
  });
}
