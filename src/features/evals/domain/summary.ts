// pass@1 and pass^k of a suite run, from one row per trial (ADR 0162 §2). Pure:
// the runner and `show` both read it.
import { passHatK, type Verdict } from "./stats.ts";

/** One trial's roll-up: all its graders' verdicts as one, or a trial the run skipped. */
export type TrialRow = {
  caseId: string;
  trial: number;
  verdict: Verdict;
  /** Not run because the run's budget was spent; it counts in no rate. */
  skipped: boolean;
  costUsd: number;
};

export type CaseSummary = {
  caseId: string;
  /** The trials the case asked for. */
  planned: number;
  /** Trials that ran. */
  n: number;
  /** Trials that passed every grader. */
  c: number;
  skipped: number;
  /** c / n; null when no trial ran. */
  passAt1: number | null;
  /** The chance that `planned` trials all pass; null when fewer ran. */
  passHatK: number | null;
};

export type RunSummary = {
  cases: CaseSummary[];
  /** The mean over cases that ran; null when none did. */
  passAt1: number | null;
  passHatK: number | null;
  skipped: number;
  costUsd: number;
};

const mean = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((s, x) => s + x, 0) / xs.length;

/** `planned` maps each case id to the trials it asked for. */
export function summarizeRun(
  rows: TrialRow[],
  planned: Record<string, number>,
): RunSummary {
  const ids = [...new Set(rows.map((r) => r.caseId))].sort();
  const cases = ids.map((caseId): CaseSummary => {
    const mine = rows.filter((r) => r.caseId === caseId);
    const ran = mine.filter((r) => !r.skipped);
    const c = ran.filter((r) => r.verdict === "pass").length;
    const k = planned[caseId] ?? mine.length;
    return {
      caseId,
      planned: k,
      n: ran.length,
      c,
      skipped: mine.length - ran.length,
      passAt1: ran.length === 0 ? null : c / ran.length,
      passHatK: passHatK([{ n: ran.length, c }], k),
    };
  });
  const known = (pick: (c: CaseSummary) => number | null) =>
    cases.map(pick).filter((x): x is number => x !== null);
  return {
    cases,
    passAt1: mean(known((c) => c.passAt1)),
    passHatK: mean(known((c) => c.passHatK)),
    skipped: rows.filter((r) => r.skipped).length,
    costUsd: rows.reduce((s, r) => s + r.costUsd, 0),
  };
}
