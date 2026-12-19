// The message a run's starter gets when the run ends (ADR 0168 §3), so the lead
// can stop polling. It holds the run's totals only, never a case or a reason: a
// held-out run's cases stay unseen (ADR 0167), and a lead reads the grid with
// get_eval_run when it wants more.
import type { RunReport, RunSuite } from "./runner.ts";

const pct = (x: number | null) =>
  x === null ? "-" : `${Math.round(x * 100)}%`;

/** What the starter reads: the run, how it ended and its totals. */
export function runEndMessage(
  report: RunReport,
  run: { target: string; suite: RunSuite },
): string {
  const head = `Eval run ${report.runId} of ${run.target} (${run.suite}) ${report.status}.`;
  const { summary } = report;
  const totals = `pass@1 ${pct(summary.passAt1)}, pass^k ${pct(summary.passHatK)}, skipped ${summary.skipped}, cost $${report.costUsd.toFixed(2)}.`;
  // An error text may name a case or a path, so a held-out run's stays out.
  const why =
    report.error !== undefined && run.suite !== "holdout"
      ? ` Error: ${report.error}.`
      : "";
  return `${head} ${totals}${why} Read it with get_eval_run ${report.runId}.`;
}
