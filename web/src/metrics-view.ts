import { clock, sameDay, stamp } from "./format.ts";
import { tokens } from "./metrics.ts";
import type { MetricsBucket, SeriesPoint } from "./wire.ts";

// The pure parts of the Metrics view (design step 13): ranges and their
// buckets, labels, and the geometry of the cost chart.

export const RANGES = ["1h", "24h", "7d", "30d"] as const;
export type Range = (typeof RANGES)[number];
export const DEFAULT_RANGE: Range = "24h";

export const readRange = (since: string | undefined): Range =>
  RANGES.find((r) => r === since) ?? DEFAULT_RANGE;

const BUCKETS: Record<Range, MetricsBucket> = {
  "1h": "30m",
  "24h": "30m",
  "7d": "1h",
  "30d": "1d",
};
const BUCKET_WORDS: Record<MetricsBucket, string> = {
  "30m": "30 min",
  "1h": "1 h",
  "1d": "1 day",
};
const BUCKET_MS: Record<MetricsBucket, number> = {
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "1d": 24 * 60 * 60_000,
};

export const bucketOf = (range: Range): MetricsBucket => BUCKETS[range];

export const chartTitle = (range: Range): string =>
  `Cost per ${BUCKET_WORDS[BUCKETS[range]]}`;

/** `41k of 1M`; `41k` without a window; a dash without context. */
export function contextText(
  c: { used: number; window?: number } | undefined,
): string {
  if (!c) return "—";
  return c.window === undefined
    ? tokens(c.used)
    : `${tokens(c.used)} of ${tokens(c.window)}`;
}

/** A share as a whole percent; 0% of nothing. */
export const percent = (part: number, whole: number): string =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%";

export type Bar = {
  x: number;
  y: number;
  width: number;
  height: number;
  at: string;
  costUsd: number;
  turns: number;
  /** The window had a failed turn: drawn red. */
  failed: boolean;
};
export type ChartLayout = {
  bars: Bar[];
  yTicks: { y: number; label: string }[];
  xTicks: { x: number; label: string }[];
};

const MAX_BAR = 40;
const X_TICKS = 6;
// Heights go in quarter pixels, which add up exactly.
const quarter = (n: number) => Math.round(n * 4) / 4;

/** The step of a 1, 2, 2.5, 5 × 10ⁿ axis that gives about four ticks up to `max`. */
function niceStep(max: number): number {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const factor = [1, 2, 2.5, 5, 10].find((f) => f * mag >= raw - 1e-12) ?? 10;
  return factor * mag;
}

const dollars = (n: number, step: number) =>
  Number.isInteger(n)
    ? `$${n}`
    : `$${n.toFixed(step >= 0.01 ? 2 : Math.min(6, Math.ceil(-Math.log10(step)) + 1))}`;

/**
 * Bars, y ticks (dollars, $0 at the bottom) and 5–7 x ticks for a series, in a
 * plot area of `size`. A day or more shows `Dec 8`, less shows `13:30`.
 */
export function chartLayout(
  series: SeriesPoint[],
  size: { width: number; height: number },
): ChartLayout {
  if (series.length === 0) return { bars: [], yTicks: [], xTicks: [] };
  const peak = Math.max(...series.map((p) => p.costUsd));
  const step = peak > 0 ? niceStep(peak) : 1;
  const ticks = Math.max(1, Math.ceil(peak / step - 1e-9));
  const top = step * ticks;
  const slot = size.width / series.length;
  const width = Math.min(Math.max(slot - 1, slot * 0.7), MAX_BAR);
  const bars = series.map((p, i): Bar => {
    const height = quarter((p.costUsd / top) * size.height);
    return {
      x: i * slot + (slot - width) / 2,
      y: size.height - height,
      width,
      height,
      at: p.at,
      costUsd: p.costUsd,
      turns: p.turns,
      failed: p.failed > 0,
    };
  });
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => ({
    y: quarter(size.height - (i / ticks) * size.height),
    label: dollars(Number((i * step).toPrecision(10)), step),
  }));
  const first = Date.parse(series[0]?.at ?? "");
  const last = Date.parse(series[series.length - 1]?.at ?? "");
  // Daily buckets, or a span of more than two days: dates. A day of smaller
  // buckets (a "24h" range spans exactly one) still reads as times.
  const days =
    last - first > 2 * BUCKET_MS["1d"] ||
    Date.parse(series[1]?.at ?? "") - first >= BUCKET_MS["1d"];
  // Times only, until the span crosses midnight: then the first tick and the
  // first of each new day carry their date (`Dec 8 15:00`), so `15:00 … 15:00`
  // is never two different days.
  const crossesMidnight = !days && !sameDay(first, last);
  const label = (at: string, before: string | undefined) =>
    days
      ? (stamp(at).split(",")[0] ?? "")
      : crossesMidnight && (before === undefined || !sameDay(at, before))
        ? stamp(at).replace(",", "")
        : clock(at).slice(0, 5);
  const picks =
    series.length < 7
      ? series.map((_, i) => i)
      : Array.from({ length: X_TICKS }, (_, k) =>
          Math.round((k * (series.length - 1)) / (X_TICKS - 1)),
        );
  const xTicks = picks.map((i, k) => ({
    x: (bars[i]?.x ?? 0) + width / 2,
    label: label(
      series[i]?.at ?? "",
      k === 0 ? undefined : series[picks[k - 1] ?? 0]?.at,
    ),
  }));
  return { bars, yTicks, xTicks };
}
