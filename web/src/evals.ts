// Numbers and words of the Evals views (docs/design/evals/DESIGN.md): one place
// decides how a rate reads, so a tile, a heat cell and a KPI never differ.
import type {
  Efficiency,
  EvalCalibrationRow,
  EvalRun,
  EvalRunView,
  Rate,
  Scorecard,
  ScorecardsView,
  ScorecardWeek,
} from "../../src/contract/evals.ts";

export type {
  EvalCalibrationRow,
  EvalGradeView,
  EvalLabelEvidence,
  EvalLabellingItem,
  EvalLabellingSettings,
  EvalLabellingState,
  EvalLabellingView,
  EvalLabelQueueItem,
  EvalRun,
  EvalRunsView,
  EvalRunView,
  EvalTrialView,
} from "../../src/contract/evals.ts";

export type EvalRate = Rate;
export type EvalWeek = ScorecardWeek;
export type EvalScorecard = Scorecard;
export type EvalScorecards = ScorecardsView;
export type EvalProblem = ScorecardsView["errors"][number];

/** Below this many tasks a rate is written `x of n`, not as a percent. */
export const MIN_N = 5;

export const RANGES = ["4w", "8w", "all"] as const;
export type EvalRange = (typeof RANGES)[number];
export const RANGE_LABEL: Record<EvalRange, string> = {
  "4w": "4 w",
  "8w": "8 w",
  all: "All",
};
export const readEvalRange = (raw: string | undefined): EvalRange =>
  RANGES.find((r) => r === raw) ?? "8w";

/** The `since` of the API for a range; none for All. */
export const sinceOf = (r: EvalRange): string | undefined =>
  r === "4w" ? "28d" : r === "8w" ? "56d" : undefined;
/** The range twice as long, to read the period before. */
export const doubleSince = (r: EvalRange): string | undefined =>
  r === "4w" ? "56d" : r === "8w" ? "112d" : undefined;
const DAYS: Record<EvalRange, number | null> = {
  "4w": 28,
  "8w": 56,
  all: null,
};

/** The rate dimensions, in the order a profile shows them, and their words. */
export const RATE_DIMS = ["success", "rating", "verified", "policy"] as const;
export type RateDim = (typeof RATE_DIMS)[number];
export const DIM_LABEL: Record<RateDim, string> = {
  success: "Success",
  rating: "Rating",
  verified: "Verified first try",
  policy: "Policy",
};

/** A week's rate for a dimension, when the week has it. */
export const rateOf = (
  w: Pick<EvalWeek, RateDim>,
  dim: RateDim,
): EvalRate | undefined => w[dim];

export const pct = (r: number) => Math.round(r * 100);

/** The Wilson 95% interval of `pass` of `n`. */
export function wilson(
  pass: number,
  n: number,
): { low: number | null; high: number | null } {
  if (n === 0) return { low: null, high: null };
  const z = 1.96;
  const p = pass / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** A rate with its interval, from counts. */
export function rateFrom(pass: number, n: number): EvalRate {
  return { n, pass, rate: n === 0 ? null : pass / n, ...wilson(pass, n) };
}

/** What a tile prints: the value, and `x of n · low–high%` under it. Never a percent without its n. */
export function tileText(
  r: EvalRate,
  dim: string,
): { value: string; sub: string } {
  if (r.n === 0 || r.rate === null) {
    const what =
      dim === "rating" ? "ratings" : dim === "verified" ? "verdicts" : "tasks";
    return { value: "—", sub: `No ${what} yet (n 0)` };
  }
  if (r.n < MIN_N) {
    return {
      value: `${r.pass} of ${r.n}`,
      sub: `n ${r.n} · too few for a rate`,
    };
  }
  const range =
    r.low !== null && r.high !== null ? ` · ${pct(r.low)}–${pct(r.high)}%` : "";
  return { value: `${pct(r.rate)}%`, sub: `${r.pass} of ${r.n}${range}` };
}

export type Heat = "none" | "small" | "1" | "2" | "3" | "4" | "5";

/** The fill of a heat cell; the number is always printed too. */
export function heatBucket(rate: number | null, n: number): Heat {
  if (rate === null || n === 0) return "none";
  if (n < MIN_N) return "small";
  return rate < 0.5
    ? "1"
    : rate < 0.7
      ? "2"
      : rate < 0.8
        ? "3"
        : rate < 0.9
          ? "4"
          : "5";
}

/** A signed change; the minus is a real minus sign. */
export function signed(delta: number, unit = ""): string {
  const v = Number(Math.abs(delta).toFixed(1));
  const body = `${v}${unit ? ` ${unit}` : ""}`;
  return v === 0 ? body : `${delta < 0 ? "−" : "+"}${body}`;
}

/** Everything up to `agents/`, `teams/` or `.agentbus/` is dropped: no absolute path reaches the page. */
export function repoRelative(file: string): string {
  const at = file.search(/(?:^|\/)(?:\.agentbus|agentbus|agents|teams)\//);
  if (at < 0) return file.split("/").pop() ?? file;
  return file.slice(file.startsWith("/", at) ? at + 1 : at);
}

/** The error that keeps a target from being scored, with the profile it names. */
export function profileProblem(
  errors: EvalProblem[],
  target: string,
): { name: string; path: string } | undefined {
  const suffix = target.startsWith("team:")
    ? `teams/${target.slice(5)}/team.md`
    : `agents/${target}/agent.md`;
  const e = errors.find((x) => x.file.endsWith(suffix));
  if (!e) return undefined;
  return {
    name: /no profile "([^"]+)"/.exec(e.problem)?.[1] ?? "unknown",
    path: repoRelative(e.file),
  };
}

type Tone = "good" | "bad" | "flat";
export type Change = { text: string; tone: Tone };
export type EfficiencyChange = {
  cost?: Change;
  turns?: Change;
  tools?: Change;
  time?: Change;
};

/** The mean of one number over weeks, weighted by their tasks. */
function weighted(
  weeks: EvalWeek[],
  pick: (e: Efficiency) => number | null,
): number | null {
  let sum = 0;
  let count = 0;
  for (const w of weeks) {
    const v = w.efficiency ? pick(w.efficiency) : null;
    if (v !== null) {
      sum += v * w.tasks;
      count += w.tasks;
    }
  }
  return count === 0 ? null : sum / count;
}

/** The change of each efficiency number against the weeks before. Lower is better for all four. */
export function efficiencyChange(
  now: Efficiency | null,
  before: EvalWeek[],
): EfficiencyChange {
  if (!now) return {};
  const one = (
    value: number | null,
    prev: number | null,
    text: (d: number) => string,
  ): Change | undefined => {
    if (value === null || prev === null) return undefined;
    const d = value - prev;
    const flat = Math.abs(d) <= Math.abs(prev) * 0.01;
    return {
      text: flat ? text(0) : text(d),
      tone: flat ? "flat" : d < 0 ? "good" : "bad",
    };
  };
  const money = (d: number) =>
    d === 0 ? "$0.00" : `${d < 0 ? "−" : "+"}$${Math.abs(d).toFixed(2)}`;
  const out: EfficiencyChange = {};
  const set = <K extends keyof EfficiencyChange>(
    k: K,
    c: Change | undefined,
  ) => {
    if (c) out[k] = c;
  };
  set(
    "cost",
    one(
      now.costPerSuccessUsd,
      weighted(before, (e) => e.costPerSuccessUsd),
      money,
    ),
  );
  set(
    "turns",
    one(
      now.turnsPerTask,
      weighted(before, (e) => e.turnsPerTask),
      (d) => signed(d),
    ),
  );
  set(
    "tools",
    one(
      now.toolCallsPerTask,
      weighted(before, (e) => e.toolCallsPerTask),
      (d) => signed(d),
    ),
  );
  set(
    "time",
    one(
      now.medianWallSeconds,
      weighted(before, (e) => e.medianWallSeconds),
      (d) => signed(d, "s"),
    ),
  );
  return out;
}

/** The weeks that start before the range does: the period to compare with. */
export function weeksBefore(
  weeks: EvalWeek[],
  range: EvalRange,
  now: number,
): EvalWeek[] {
  const days = DAYS[range];
  if (days === null) return [];
  const cut = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
  return weeks.filter((w) => w.week < cut);
}

/** The first week-start label as `d Mon`, for chart ticks. */
export function weekLabel(week: string): string {
  const d = new Date(`${week}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en", { month: "short", timeZone: "UTC" })}`;
}

// ── Suite runs (GET /api/evals/runs, /runs/:id) ──────────────────────────────

/** The word that always goes with a verdict's glyph. */
export const TRIAL_WORD = {
  pass: "✓ pass",
  fail: "✗ fail",
  unknown: "? unknown",
} as const;

export const shortSha = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");

/** A judge's grader id: `judge:<rubric>@<sha>`. */
export const isJudgeGrader = (grader: string) => grader.startsWith("judge:");

/**
 * Calibrated against labels the human had a part in. A judge calibrated on an
 * agent's labels alone is never shown as checked.
 */
export const humanChecked = (j: {
  calibrated?: boolean | undefined;
  calibratedBy?: string | null | undefined;
}) => j.calibrated === true && j.calibratedBy !== "agent";

/**
 * A grade's verdict as the page writes it. A judge that is not calibrated
 * (ADR 0162 §5) is prefixed `~`: it is an estimate, not a measurement.
 */
export function gradeWord(g: {
  verdict: string;
  grader: string;
  calibrated?: boolean | undefined;
  calibratedBy?: string | undefined;
}): string {
  return `${isJudgeGrader(g.grader) && !humanChecked(g) ? "~" : ""}${g.verdict}`;
}

export type CaseChange = {
  kind: "fixed" | "broke" | "same" | "new";
  /** The earlier run's passes of its trials: `1 of 3`. */
  was?: string;
};
export type PairedChange = {
  fixed: number;
  broke: number;
  same: number;
  cases: Record<string, CaseChange>;
};

const allPass = (c: { n: number; c: number }) => c.n > 0 && c.c === c.n;

/** A run against the run before it, case by case on pass^k. Null with no earlier run. */
export function pairedChange(
  now: EvalRunView,
  before: EvalRunView | null | undefined,
): PairedChange | null {
  if (!before) return null;
  const out: PairedChange = { fixed: 0, broke: 0, same: 0, cases: {} };
  const was = new Map(before.cases.map((c) => [c.caseId, c]));
  for (const c of now.cases) {
    const old = was.get(c.caseId);
    if (!old) {
      out.cases[c.caseId] = { kind: "new" };
      continue;
    }
    const wasText = `${old.c} of ${old.n}`;
    if (allPass(c) && !allPass(old)) {
      out.fixed++;
      out.cases[c.caseId] = { kind: "fixed", was: wasText };
    } else if (!allPass(c) && allPass(old)) {
      out.broke++;
      out.cases[c.caseId] = { kind: "broke", was: wasText };
    } else {
      out.same++;
      out.cases[c.caseId] = { kind: "same" };
    }
  }
  return out;
}

export const changeText = (p: PairedChange | null) =>
  p ? `${p.fixed} fixed · ${p.broke} broke · ${p.same} same` : "first run";

export const caseChangeText = (c: CaseChange | undefined) =>
  !c
    ? "—"
    : c.kind === "fixed" || c.kind === "broke"
      ? `${c.kind} (was ${c.was})`
      : c.kind;

/** What a run reads as in two numbers: trials that passed of those that ran, cases that passed every trial. */
export function runTotals(v: EvalRunView): {
  n: number;
  c: number;
  cases: number;
  allPass: number;
} {
  const ran = v.cases.filter((c) => c.n > 0);
  return {
    n: v.cases.reduce((s, c) => s + c.n, 0),
    c: v.cases.reduce((s, c) => s + c.c, 0),
    cases: ran.length,
    allPass: ran.filter(allPass).length,
  };
}

/**
 * pass^k of a run, the same everywhere it is printed: below the minimum n it is
 * `x of n` with no rate, from there a percent over `x/n`. Its n is the cases.
 */
export function passKText(
  allPass: number,
  cases: number,
): { value: string; sub: string } {
  if (cases === 0) return { value: "—", sub: "no cases" };
  if (cases < MIN_N) return { value: `${allPass} of ${cases}`, sub: "cases" };
  return {
    value: `${pct(allPass / cases)}%`,
    sub: `${allPass}/${cases} cases`,
  };
}

/** The earlier run of the same target and suite in a newest-first list. */
export function runBefore(runs: EvalRun[], run: EvalRun): EvalRun | undefined {
  return runs
    .filter(
      (r) =>
        r.target === run.target &&
        r.suite === run.suite &&
        r.startedAt < run.startedAt,
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
}

// ── Reports, proposals and failure labels (E4: not served yet) ───────────────
// The shapes are the design's (docs/design/evals/DESIGN.md, Proposals and
// FailureBars). Nothing serves them yet, so `findingsSource.load` answers with
// empty lists; when E4 adds an endpoint, only this function changes.

export type ProposalOutcome =
  | "proposed"
  | "waiting for you"
  | "approved"
  | "landed"
  | "confirmed"
  | "refuted";

export type EvalProposal = {
  id: string;
  title: string;
  outcome: ProposalOutcome;
  /** The run or review that supports it: `run r_77aa`. */
  evidence: string;
  /** What it would change, when it is a paired change: `builder/SOUL.md`. */
  change?: string;
};

export type EvalReport = {
  id: string;
  /** A weekly review by the eval lead, or an auditor's report. */
  kind: "review" | "audit";
  title: string;
  /** ISO time. */
  at: string;
  /** The agent that wrote it. */
  author: string;
  markdown: string;
};

export type EvalFailure = { label: string; count: number };

export type EvalFindings = {
  reports: EvalReport[];
  proposals: EvalProposal[];
  /** Failure labels over labelled tasks, all agents. */
  failures: EvalFailure[];
  labelled: number;
  agents: number;
};

export const NO_FINDINGS: EvalFindings = {
  reports: [],
  proposals: [],
  failures: [],
  labelled: 0,
  agents: 0,
};

/** The one place the E4 data comes from. An object, so a test can replace `load`. */
export const findingsSource = {
  load: async (): Promise<EvalFindings> => NO_FINDINGS,
};

/** The failure labels by count, most first; the top `n` (the rest sit behind "By agent"). */
export const topFailures = (failures: EvalFailure[], n = 5): EvalFailure[] =>
  [...failures].sort((a, b) => b.count - a.count).slice(0, n);

/** Reports, newest first. */
export const newestFirst = (reports: EvalReport[]): EvalReport[] =>
  [...reports].sort((a, b) => b.at.localeCompare(a.at));

// ── Labels and calibration (GET /api/evals/labels/queue, /calibration) ───────

/** A judge counts as calibrated from this many dev labels (src/features/evals/domain/model/calibration.ts). */
export const MIN_DEV_LABELS = 20;

/** A rubric's name as a label: `covers-request` is "Covers request". */
export const rubricLabel = (name: string) => {
  const spaced = name.replace(/[-_]/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const two = (v: number | null) => (v === null ? "—" : v.toFixed(2));

/** What the calibration strip says of one judge: calibrated with its numbers, or what it still needs. */
export function calibrationText(r: EvalCalibrationRow): {
  calibrated: boolean;
  text: string;
} {
  if (r.calibrated) {
    const rates = `TPR ${two(r.tpr)} · TNR ${two(r.tnr)}`;
    return {
      calibrated: true,
      text:
        r.basis === "agent"
          ? `calibrated on agent labels · ${rates} · n ${r.n}`
          : `calibrated · ${rates} · κ ${two(r.kappa)} · n ${r.n}`,
    };
  }
  if (r.n < MIN_DEV_LABELS) {
    return {
      calibrated: false,
      text: `needs ${MIN_DEV_LABELS - r.n} more dev labels (${r.n} of ${MIN_DEV_LABELS})`,
    };
  }
  return {
    calibrated: false,
    text: `${r.reason ?? "below the bar"} · TPR ${two(r.tpr)} · TNR ${two(r.tnr)} · n ${r.n}`,
  };
}

/** Whose labels a calibration rests on: `31 labels by you · 6 by eval-labeller`. */
export function provenanceText(r: EvalCalibrationRow): string {
  if (r.basis === "human") return `${r.humanLabels} labels by you`;
  const agent = `${r.agentLabels} by eval-labeller`;
  return r.basis === "agent"
    ? `0 by you · ${agent}`
    : `${r.humanLabels} labels by you · ${agent}`;
}

/** Whether the judge that gave a verdict (rubric version and model) is calibrated. */
export const judgeCalibrated = (
  rows: EvalCalibrationRow[],
  rubric: string,
  sha: string,
  model: string,
) =>
  rows.some(
    (r) =>
      r.rubric === rubric &&
      r.rubricSha === sha &&
      r.judgeModel === model &&
      humanChecked({ calibrated: r.calibrated, calibratedBy: r.basis }),
  );

/** The dev labels a rubric has, by its best-labelled judge. */
export const devLabels = (rows: EvalCalibrationRow[], rubric: string) =>
  Math.max(0, ...rows.filter((r) => r.rubric === rubric).map((r) => r.n));

/** The queue's counts: items waiting, and those where the judge and the caller disagree. */
export const queueCounts = (items: { disagrees: boolean }[]) => ({
  total: items.length,
  disagree: items.filter((i) => i.disagrees).length,
});

export const money = (v: number | null) =>
  v === null ? "—" : `$${v.toFixed(2)}`;

/** A date and time as the tables print it. */
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
