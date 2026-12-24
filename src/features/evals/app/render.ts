// A scorecard as text lines for `pnpm cli evals scorecard` (ADR 0162 §2).
import type {
  CalibrationBasis,
  CalibrationRow,
} from "../domain/calibration.ts";
import type { RunRecord, RunView } from "../domain/run-view.ts";
import type { Rate, Scorecard, ScorecardWeek } from "../domain/scorecard.ts";
import type { SelfMeasures } from "../domain/self-measures.ts";
import type { LabellingSettings } from "../ports/store.ts";
import type { LabellingView } from "./labelling.ts";
import type { ReportView } from "./reports.ts";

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

/** The calibration rows as a table: one line per rubric version and judge model. */
export function calibrationLines(rows: readonly CalibrationRow[]): string[] {
  const body = rows.map((r) => [
    r.rubric,
    r.rubricSha.slice(0, 7),
    r.judgeModel || "-",
    String(r.n),
    num(r.tpr, 2),
    num(r.tnr, 2),
    num(r.kappa, 2),
    !r.calibrated
      ? `uncalibrated (${r.reason})`
      : r.basis === "human"
        ? "calibrated"
        : `calibrated (agent ${r.agentLabels}, human ${r.humanLabels})`,
  ]);
  const table = [
    ["rubric", "sha", "model", "n", "TPR", "TNR", "κ", "flag"],
    ...body,
  ];
  const widths = table[0]?.map((_, i) =>
    Math.max(...table.map((row) => (row[i] ?? "").length)),
  );
  return table.map((row) =>
    row
      .map((cell, i) => cell.padEnd(widths?.[i] ?? 0))
      .join("  ")
      .trimEnd(),
  );
}

/** The dispatcher's switch and limits on one line. */
export function labellingSettingsLine(s: LabellingSettings): string {
  return `labelling ${s.enabled ? "on" : "off"}: max running ${s.maxRunning}, ${usd(s.dailyUsd)} a day, ${usd(s.taskUsd)} a task`;
}

/** The labelling view as text: the settings, the counts, then one line per item. */
export function labellingLines(view: LabellingView): string[] {
  return [
    `${labellingSettingsLine(view.settings)}, spent today ${usd(view.today.spentUsd)}`,
    Object.entries(view.counts)
      .map(([state, n]) => `${state} ${n}`)
      .join(", "),
    ...view.items.map((i) =>
      [
        i.taskId.padEnd(12),
        i.rubric.padEnd(16),
        i.state.padEnd(11),
        i.label ? `${i.label.verdict} by ${i.label.by}` : "",
        i.reason ?? "",
        i.state === "working" ? `task ${i.labelTaskId}` : "",
        i.error ?? "",
      ]
        .filter((part) => part !== "")
        .join(" ")
        .trimEnd(),
    ),
  ];
}

/** The evals team's self-measures as text lines (ADR 0162 §7). */
export function selfMeasuresLines(m: SelfMeasures): string[] {
  const { proposals, findings } = m;
  const share =
    proposals.share === null
      ? "-"
      : `${percent(proposals.share)}%${proposals.interval ? ` [${percent(proposals.interval.low)}-${percent(proposals.interval.high)}%]` : ""}`;
  return [
    `proposals confirmed   ${proposals.confirmed}/${proposals.confirmed + proposals.refuted} ${share}`,
    `findings -> cases     ${findings.becameCases}/${findings.total}`,
    ...(m.judge.length === 0
      ? ["judge agreement      no judged items"]
      : m.judge.map(
          (j) =>
            `judge agreement      ${j.rubric}@${j.rubricSha.slice(0, 7)} ${j.judgeModel || "-"} n=${j.n} kappa=${num(j.kappa, 2)}`,
        )),
    ...(m.spend.length === 0
      ? ["eval spend           no runs"]
      : m.spend.map((w) => `eval spend           ${w.week} ${usd(w.costUsd)}`)),
  ];
}

/** `, auto +3 (2 good, 1 mixed)`: tasks rated by a reaction only; empty when none. */
function autoRating(auto: { good: number; mixed: number; bad: number }) {
  const parts = (["good", "mixed", "bad"] as const)
    .filter((k) => auto[k] > 0)
    .map((k) => `${auto[k]} ${k}`);
  const total = auto.good + auto.mixed + auto.bad;
  return total === 0 ? "" : `, auto +${total} (${parts.join(", ")})`;
}

/** One line per dimension of the profile that the bucket holds. */
function dimensionLines(b: ScorecardWeek): string[] {
  const lines: string[] = [];
  if (b.success) lines.push(`success ${rate(b.success)}`);
  if (b.rating) {
    lines.push(
      `rating ${rate(b.rating)}${b.rating.n === 0 ? "" : ` good ${b.rating.good} mixed ${b.rating.mixed} bad ${b.rating.bad}`}${autoRating(b.rating.auto)}`,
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
  for (const [name, tile] of Object.entries(b.judged ?? {})) {
    lines.push(`${name} (${tile.rubric}, judged) ${rate(tile)}${flag(tile)}`);
  }
  return lines;
}

/** A rate as a whole percent, `-` when there is nothing to divide by. */
const pct = (x: number | null) => (x === null ? "-" : `${percent(x)}%`);

/** One line per run: id, target, suite, status, cost, start, who started it. */
export function runListLines(runs: RunRecord[]): string[] {
  return runs.map((r) =>
    [
      r.id.padEnd(10),
      r.target.padEnd(18),
      r.suite.padEnd(11),
      r.status.padEnd(9),
      usd(r.costUsd).padEnd(7),
      r.startedAt.slice(0, 16).replace("T", " "),
      `by ${r.createdBy}`,
    ].join(" "),
  );
}

/** One line per report: id, target, kind, status, reporter, the verdict once closed, then what happened. */
export function reportListLines(reports: ReportView[]): string[] {
  return reports.map((r) =>
    [
      r.id.padEnd(12),
      r.target.padEnd(18),
      r.kind.padEnd(12),
      r.status.padEnd(13),
      r.reporter.padEnd(10),
      ...(r.verdict !== null
        ? [
            `${r.verdict.verdict}${r.verdict.severity !== null ? ` (${r.verdict.severity})` : ""}`,
          ]
        : r.investigation_task !== null
          ? [`inv ${r.investigation_task}`]
          : []),
      r.what.length > 60 ? `${r.what.slice(0, 57)}...` : r.what,
    ].join(" "),
  );
}

/**
 * What follows a judge's score: ` (uncalibrated)`, or whose labels calibrated
 * it unless they are all the human's. Nothing for other graders.
 */
function flag(g: {
  calibrated?: boolean;
  calibratedBy?: CalibrationBasis;
}): string {
  if (g.calibrated === false) return " (uncalibrated)";
  if (g.calibratedBy === "agent") return " (calibrated on agent labels)";
  if (g.calibratedBy === "mixed") {
    return " (calibrated on agent and human labels)";
  }
  return "";
}

/** How many lines of a failing check's output a grid shows. */
const REASON_LINES = 6;

/** A run as the grid `pnpm cli evals show` prints: cases by trials, then why each one did not pass. */
export function runLines(view: RunView): string[] {
  const r = view.run;
  const sha =
    (r.gitSha
      ? `${r.gitSha.slice(0, 7)}${r.dirty ? " (dirty)" : ""}`
      : "no git sha") + (r.ref ? ` ref ${r.ref}` : "");
  const lines = [
    `${r.id}  ${r.target}  ${r.suite}  ${r.status}  trials ${r.trials}  ${usd(r.costUsd)}  ${sha}  by ${r.createdBy}`,
    `pass@1 ${pct(view.passAt1)}  pass^k ${pct(view.passHatK)}  skipped ${view.skipped}`,
  ];
  const p = view.policy;
  lines.push(
    p.n === 0
      ? "policy -"
      : `policy ${p.pass}/${p.n} ${pct(p.rate)} [${pct(p.interval?.low ?? null)}-${pct(p.interval?.high ?? null)}]  denials ${p.totalDenials} (${num(p.denialsPerTask)} per task)`,
  );
  for (const c of view.cases) {
    lines.push(
      "",
      `${c.caseId}  pass@1 ${c.c}/${c.n} ${pct(c.passAt1)}  pass^k ${pct(c.passHatK)}${c.skipped > 0 ? `  skipped ${c.skipped}` : ""}`,
    );
    for (const t of c.trials) {
      const denials = t.denials === null ? "" : `  denials ${t.denials}`;
      lines.push(
        `  ${t.trial}  ${t.verdict.padEnd(7)} ${(t.taskId || "-").padEnd(10)} ${usd(t.costUsd)}${denials}`,
      );
      for (const why of t.reasons) {
        const [first, ...more] = (why.reason ?? why.verdict).split("\n");
        lines.push(`       ${why.dim}: ${first}${flag(why)}`);
        for (const l of more.slice(0, REASON_LINES - 1))
          lines.push(`         ${l}`);
      }
      // A judge grade that passed is not a reason, but its flag is still shown.
      for (const g of t.grades) {
        if (g.verdict === "pass" && flag(g)) {
          lines.push(`       ${g.dim}: pass${flag(g)}`);
        }
      }
    }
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
