// Numbers and words of the Evals views (docs/design/evals/DESIGN.md): one place
// decides how a rate reads, so a tile, a heat cell and a KPI never differ.
import type {
  Efficiency,
  Rate,
  Scorecard,
  ScorecardsView,
  ScorecardWeek,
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
    return {
      value: "—",
      sub: dim === "rating" ? "No ratings yet (n 0)" : "No tasks yet (n 0)",
    };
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
  const at = file.search(/(?:^|\/)(?:\.agentbus|agents|teams)\//);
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
