// A scorecard as text lines for `pnpm cli evals scorecard` (ADR 0162 §2).
import type { Rate, Scorecard, ScorecardWeek } from "../domain/scorecard.ts";

const percent = (x: number | null) =>
  x === null ? "-" : `${Math.round(x * 100)}`;

/** `41/52 79% [66-88%]`, or `0/0 -` when nothing was judged. */
function rate(r: Rate): string {
  return r.n === 0
    ? `${r.pass}/${r.n} -`
    : `${r.pass}/${r.n} ${percent(r.rate)}% [${percent(r.low)}-${percent(r.high)}%]`;
}

const num = (x: number | null, digits = 1) =>
  x === null ? "-" : x.toFixed(digits);

const usd = (x: number | null) => (x === null ? "-" : `$${x.toFixed(2)}`);

const seconds = (x: number | null) => (x === null ? "-" : `${Math.round(x)}s`);

/** One line per dimension of the profile that the bucket holds. */
function dimensionLines(b: ScorecardWeek): string[] {
  const lines: string[] = [];
  if (b.success) lines.push(`success ${rate(b.success)}`);
  if (b.rating) {
    lines.push(
      `rating ${rate(b.rating)}${b.rating.n === 0 ? "" : ` good ${b.rating.good} mixed ${b.rating.mixed} bad ${b.rating.bad}`}`,
    );
  }
  if (b.verified) lines.push(`verified ${rate(b.verified)}`);
  if (b.policy) {
    const p = b.policy;
    lines.push(
      `policy ${rate(p)} denials ${p.denials} (${num(p.denialsPerTask)} per task) timeouts ${p.timeouts} stalls ${p.stalls} retries ${p.retries}`,
    );
  }
  if (b.efficiency) {
    const e = b.efficiency;
    lines.push(
      `efficiency ${usd(e.costPerSuccessUsd)} per success, ${num(e.turnsPerTask)} turns, ${num(e.toolCallsPerTask)} tool calls, ${seconds(e.medianWallSeconds)} median wall`,
    );
  }
  if (b.collaboration) {
    const c = b.collaboration;
    lines.push(
      `collaboration ${num(c.subtasksPerTask)} subtasks, depth ${num(c.meanDepth)} (max ${num(c.maxDepth, 0)}), rework ${num(c.reworkPerTask)}, questions ${num(c.questionsPerTask)}, approvals ${num(c.approvalsPerTask)} per task`,
    );
  }
  return lines;
}

/** The lines of one scorecard: the whole range, a line per week, then the versions. */
export function scorecardLines(card: Scorecard): string[] {
  const lines = [`${card.target} (profile ${card.profile})`];
  const indent = "  ";
  lines.push(`${indent}tasks ${card.total.tasks}`);
  for (const l of dimensionLines(card.total)) lines.push(indent + l);
  lines.push(`${indent}canceled ${card.total.canceled}`);
  for (const w of card.weeks) {
    const parts = [`tasks ${w.tasks}`];
    if (w.success) parts.push(`success ${rate(w.success)}`);
    if (w.rating) parts.push(`rating ${rate(w.rating)}`);
    parts.push(`canceled ${w.canceled}`);
    lines.push(`${indent}${w.week}  ${parts.join("  ")}`);
  }
  for (const v of card.versions) {
    lines.push(
      `${indent}version ${v.sha.slice(0, 7)} ${v.date.slice(0, 10)} ${v.subject}`,
    );
  }
  return lines;
}
