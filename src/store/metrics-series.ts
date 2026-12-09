// The time series, failure list, budgets and per-turn rows behind
// `GET /api/metrics?bucket=` and `GET /api/metrics/turns` (redesign step 12,
// ADR 0115 addendum). They read the same facts as the roll-up.
import type { Facts } from "./metrics-facts.ts";

export type MetricsBucket = "30m" | "1h" | "1d";

const SIZES: Record<MetricsBucket, number> = {
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "1d": 24 * 60 * 60_000,
};

export const METRICS_BUCKETS = Object.keys(SIZES) as MetricsBucket[];

/** More buckets than a chart can show; ask for a larger bucket or a shorter range. */
export const MAX_BUCKETS = 2000;

/** How many failures the list keeps, newest first; `summary.failedTurns` has the total. */
export const FAILURES_LIMIT = 50;

export class TooManyBuckets extends Error {
  constructor(count: number, bucket: MetricsBucket) {
    super(
      `${count} buckets of ${bucket} is too many buckets (at most ${MAX_BUCKETS}); use a larger bucket or a shorter range`,
    );
  }
}

/** One bucket, `at` being its start (UTC, ISO). Turns include the failed ones. */
export type SeriesPoint = {
  at: string;
  /** What the turns in it cost (turn cost only, never task cost). */
  costUsd: number;
  turns: number;
  failed: number;
};

export type FailureRow = {
  at: string;
  /** `delivery`: the message died. `turn`: the turn went through after a try failed. */
  kind: "turn" | "delivery";
  agent: string;
  thread: string;
  text: string;
};

export type BudgetRow = { task: string; costUsd: number; budgetUsd: number };

/** One turn, or one message that died; the fields a source did not report are absent. */
export type MetricsTurnRow = {
  message: string;
  agent: string;
  thread: string;
  at: string;
  failed: boolean;
  model?: string;
  attempts: number;
  fallbacks: number;
  tokens?: { in: number; cached: number; out: number };
  costUsd?: number;
  durationMs?: number;
  context?: { used: number; window?: number };
  rssBytes?: number;
  peakRssBytes?: number;
  cpuSeconds?: number;
  error?: string;
};

/**
 * Cost, turns and failed turns per bucket, every bucket of the range present.
 * The range runs from `since` (or the first fact) to now (or the last fact when
 * there is no `since`); a fact on a bucket's start belongs to that bucket.
 * Empty with no facts.
 */
export function metricsSeries(
  facts: Facts,
  bucket: MetricsBucket,
  since: string | undefined,
  now: number,
): SeriesPoint[] {
  if (facts.turns.length + facts.fails.length === 0) return [];
  const size = SIZES[bucket];
  const floor = (ms: number) => Math.floor(ms / size) * size;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const f of [...facts.turns, ...facts.fails]) {
    const t = Date.parse(f.at);
    low = Math.min(low, t);
    high = Math.max(high, t);
  }
  const from = floor(since !== undefined ? Date.parse(since) : low);
  const to = floor(since !== undefined ? Math.max(now, high) : high);
  const count = Math.floor((to - from) / size) + 1;
  if (count > MAX_BUCKETS) throw new TooManyBuckets(count, bucket);
  const points: SeriesPoint[] = Array.from({ length: count }, (_, i) => ({
    at: new Date(from + i * size).toISOString(),
    costUsd: 0,
    turns: 0,
    failed: 0,
  }));
  const pointOf = (at: string) =>
    points[(floor(Date.parse(at)) - from) / size] as SeriesPoint;
  for (const t of facts.turns) {
    const p = pointOf(t.at);
    p.turns += 1;
    p.costUsd += t.metrics?.costUsd ?? 0;
  }
  for (const f of facts.fails) {
    const p = pointOf(f.at);
    p.turns += 1;
    p.failed += 1;
  }
  return points;
}

/** Dead messages and turns that needed a retry, newest first. */
export function metricsFailures(facts: Facts): FailureRow[] {
  const rows: FailureRow[] = [
    ...facts.fails.map((f) => ({
      at: f.at,
      kind: "delivery" as const,
      agent: f.agent,
      thread: f.thread,
      text: f.error ?? "failed",
    })),
    ...facts.turns.flatMap((t) =>
      t.error
        ? [
            {
              at: t.at,
              kind: "turn" as const,
              agent: t.agent,
              thread: t.thread,
              text: t.error,
            },
          ]
        : [],
    ),
  ];
  rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return rows.slice(0, FAILURES_LIMIT);
}

/** Tasks in range that have a budget, the most spent first. */
export function metricsBudgets(facts: Facts): BudgetRow[] {
  return facts.tasks
    .flatMap((k) =>
      k.inRange && k.budgetUsd !== null
        ? [{ task: k.id, costUsd: k.costUsd, budgetUsd: k.budgetUsd }]
        : [],
    )
    .sort((a, b) => b.costUsd - a.costUsd || a.task.localeCompare(b.task));
}

/** Turns and dead messages as rows, newest first, at most `limit`. */
export function metricsTurnRows(facts: Facts, limit: number): MetricsTurnRow[] {
  const rows: MetricsTurnRow[] = [
    ...facts.turns.map((t) => {
      const m = t.metrics;
      return {
        message: t.message,
        agent: t.agent,
        thread: t.thread,
        at: t.at,
        failed: false,
        ...(m?.model && { model: m.model }),
        attempts: t.attempts,
        fallbacks: t.fallbacks,
        ...(m && {
          tokens: {
            in: m.inputTokens,
            cached: m.cachedTokens,
            out: m.outputTokens,
          },
          durationMs: m.durationMs,
        }),
        ...(m?.costUsd !== undefined && { costUsd: m.costUsd }),
        ...(m?.contextTokens !== undefined && {
          context: {
            used: m.contextTokens,
            ...(m.contextWindow !== undefined && { window: m.contextWindow }),
          },
        }),
        ...(m?.rssBytes !== undefined && { rssBytes: m.rssBytes }),
        ...(m?.peakRssBytes !== undefined && { peakRssBytes: m.peakRssBytes }),
        ...(m?.cpuSeconds !== undefined && { cpuSeconds: m.cpuSeconds }),
        ...(t.error && { error: t.error }),
      };
    }),
    ...facts.fails.map((f) => ({
      message: f.message,
      agent: f.agent,
      thread: f.thread,
      at: f.at,
      failed: true,
      attempts: f.attempts,
      fallbacks: 0,
      ...(f.error && { error: f.error }),
    })),
  ];
  rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return rows.slice(0, limit);
}
