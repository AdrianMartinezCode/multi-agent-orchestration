// The pure parts of the Metrics view (redesign step 13): ranges, buckets, labels, chart geometry.
import { describe, expect, it } from "vitest";
import {
  bucketOf,
  chartLayout,
  chartTitle,
  contextText,
  DEFAULT_RANGE,
  percent,
  RANGES,
  readRange,
} from "../src/metrics-view.ts";
import type { SeriesPoint } from "../src/wire.ts";

const STEP = { "30m": 30 * 60_000, "1h": 60 * 60_000, "1d": 24 * 60 * 60_000 };

/** `n` consecutive buckets from a fixed start; `cost(i)` and `failed(i)` shape them. */
const series = (
  n: number,
  size: keyof typeof STEP = "30m",
  cost: (i: number) => number = () => 1,
  failed: (i: number) => number = () => 0,
): SeriesPoint[] =>
  Array.from({ length: n }, (_, i) => ({
    at: new Date(Date.UTC(2026, 11, 1, 6, 0) + i * STEP[size]).toISOString(),
    costUsd: cost(i),
    turns: 2,
    failed: failed(i),
  }));

const size = { width: 600, height: 200 };

describe("ranges", () => {
  it("offers 1h, 24h, 7d and 30d, 24h by default", () => {
    expect([...RANGES]).toEqual(["1h", "24h", "7d", "30d"]);
    expect(DEFAULT_RANGE).toBe("24h");
  });

  it("reads a known range and falls back to 24h for anything else", () => {
    expect(readRange("7d")).toBe("7d");
    expect(readRange("1h")).toBe("1h");
    expect(readRange("30d")).toBe("30d");
    expect(readRange(undefined)).toBe("24h");
    expect(readRange("2w")).toBe("24h");
    expect(readRange("")).toBe("24h");
  });

  it("picks the bucket of each range", () => {
    expect(bucketOf("1h")).toBe("30m");
    expect(bucketOf("24h")).toBe("30m");
    expect(bucketOf("7d")).toBe("1h");
    expect(bucketOf("30d")).toBe("1d");
  });

  it("titles the chart by its bucket", () => {
    expect(chartTitle("1h")).toBe("Cost per 30 min");
    expect(chartTitle("24h")).toBe("Cost per 30 min");
    expect(chartTitle("7d")).toBe("Cost per 1 h");
    expect(chartTitle("30d")).toBe("Cost per 1 day");
  });
});

describe("contextText", () => {
  it("says used of window", () => {
    expect(contextText({ used: 41000, window: 1_000_000 })).toBe("41k of 1M");
  });

  it("says only the used tokens without a window", () => {
    expect(contextText({ used: 41000 })).toBe("41k");
    expect(contextText({ used: 92_000 })).toBe("92k");
  });

  it("says a dash without context", () => {
    expect(contextText(undefined)).toBe("—");
  });
});

describe("percent", () => {
  it("rounds to a whole percent", () => {
    expect(percent(1, 14)).toBe("7%");
    expect(percent(1, 3)).toBe("33%");
    expect(percent(2, 3)).toBe("67%");
    expect(percent(5, 5)).toBe("100%");
  });

  it("is 0% when the whole is 0", () => {
    expect(percent(0, 0)).toBe("0%");
    expect(percent(3, 0)).toBe("0%");
  });
});

describe("chartLayout", () => {
  it("gives empty arrays for an empty series", () => {
    expect(chartLayout([], size)).toEqual({ bars: [], yTicks: [], xTicks: [] });
  });

  it("draws one bar per point, left to right, each as wide as the others with a gap", () => {
    const { bars } = chartLayout(series(48), size);
    expect(bars).toHaveLength(48);
    const width = bars[0]?.width ?? 0;
    expect(width).toBeGreaterThan(0);
    for (let i = 1; i < bars.length; i++) {
      const prev = bars[i - 1];
      const bar = bars[i];
      expect(bar?.width).toBeCloseTo(width, 5);
      expect(bar?.x).toBeGreaterThan(prev?.x ?? 0);
      // At least 1px between neighbours.
      expect(
        (bar?.x ?? 0) - ((prev?.x ?? 0) + (prev?.width ?? 0)),
      ).toBeGreaterThanOrEqual(1 - 1e-9);
    }
    const last = bars[47];
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(size.width);
    expect(bars[0]?.x).toBeGreaterThanOrEqual(0);
  });

  it("carries the point's time, cost and turns on its bar", () => {
    const points = series(4, "30m", (i) => i + 1);
    const { bars } = chartLayout(points, size);
    expect(bars.map((b) => b.at)).toEqual(points.map((p) => p.at));
    expect(bars.map((b) => b.costUsd)).toEqual([1, 2, 3, 4]);
    expect(bars.map((b) => b.turns)).toEqual([2, 2, 2, 2]);
  });

  it("marks a bar failed when its window had a failed turn", () => {
    const { bars } = chartLayout(
      series(
        5,
        "30m",
        () => 1,
        (i) => (i === 1 || i === 3 ? i : 0),
      ),
      size,
    );
    expect(bars.map((b) => b.failed)).toEqual([
      false,
      true,
      false,
      true,
      false,
    ]);
  });

  it("scales a bar's height with its cost", () => {
    const { bars } = chartLayout(
      series(3, "30m", (i) => [1, 2, 0][i] ?? 0),
      size,
    );
    const [one, two, zero] = bars;
    expect(one?.height).toBeGreaterThan(0);
    expect((two?.height ?? 0) / (one?.height ?? 1)).toBeCloseTo(2, 5);
    expect(zero?.height).toBe(0);
  });

  it("keeps every bar inside the plot area, the tallest under the height", () => {
    const { bars } = chartLayout(
      series(10, "30m", (i) => 0.37 * (i + 1)),
      size,
    );
    const tallest = Math.max(...bars.map((b) => b.height));
    expect(tallest).toBeGreaterThan(0);
    expect(tallest).toBeLessThanOrEqual(size.height);
    for (const b of bars) {
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(size.height);
    }
    // The tallest is the last one.
    expect(bars[9]?.height).toBe(tallest);
  });

  it("puts $0 at the bottom of the y axis and goes up in dollars", () => {
    const { yTicks } = chartLayout(
      series(8, "30m", (i) => 0.1 * (i + 1)),
      size,
    );
    expect(yTicks.length).toBeGreaterThanOrEqual(2);
    expect(yTicks[0]?.label).toBe("$0");
    for (const t of yTicks) expect(t.label).toMatch(/^\$\d+(\.\d{2})?$/);
    for (let i = 1; i < yTicks.length; i++) {
      // Higher on the chart means a smaller y.
      expect(yTicks[i]?.y).toBeLessThan(yTicks[i - 1]?.y ?? 0);
      expect(Number((yTicks[i]?.label ?? "").slice(1))).toBeGreaterThan(
        Number((yTicks[i - 1]?.label ?? "").slice(1)),
      );
    }
  });

  it("rounds the y maximum up to a nice number that holds the tallest bar", () => {
    const { yTicks, bars } = chartLayout(
      series(6, "30m", (i) => (i === 2 ? 0.87 : 0.2)),
      size,
    );
    const top = Number((yTicks[yTicks.length - 1]?.label ?? "$0").slice(1));
    expect(top).toBeGreaterThanOrEqual(0.87);
    expect(top).toBeLessThanOrEqual(1.5);
    expect(Math.max(...bars.map((b) => b.height))).toBeLessThanOrEqual(
      size.height,
    );
  });

  it("labels the x axis with 5 to 7 ticks for 7 or more buckets", () => {
    for (const n of [7, 12, 48, 168]) {
      const { xTicks } = chartLayout(series(n, "30m"), size);
      expect(xTicks.length, `n=${n}`).toBeGreaterThanOrEqual(5);
      expect(xTicks.length, `n=${n}`).toBeLessThanOrEqual(7);
    }
  });

  it("labels each bucket when there are fewer than 7", () => {
    for (const n of [1, 3, 6]) {
      expect(chartLayout(series(n, "30m"), size).xTicks).toHaveLength(n);
    }
  });

  it("puts x ticks left to right inside the chart", () => {
    const { xTicks } = chartLayout(series(48, "30m"), size);
    for (let i = 1; i < xTicks.length; i++) {
      expect(xTicks[i]?.x).toBeGreaterThan(xTicks[i - 1]?.x ?? 0);
    }
    for (const t of xTicks) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThanOrEqual(size.width);
    }
  });

  it("writes the time of day for a series inside one day", () => {
    // Local 08:00 to 13:30: one calendar day in any time zone.
    const start = new Date(2026, 11, 1, 8, 0).getTime();
    const day = Array.from({ length: 12 }, (_, i) => ({
      at: new Date(start + i * 30 * 60_000).toISOString(),
      costUsd: 1,
      turns: 1,
      failed: 0,
    }));
    const { xTicks } = chartLayout(day, size);
    for (const t of xTicks) expect(t.label).toMatch(/^\d\d:\d\d$/);
  });

  it("dates the first label and the first of a new day when a day of windows crosses midnight", () => {
    const start = new Date(2026, 11, 1, 15, 0).getTime();
    const across = Array.from({ length: 48 }, (_, i) => ({
      at: new Date(start + i * 30 * 60_000).toISOString(),
      costUsd: 1,
      turns: 1,
      failed: 0,
    }));
    const { xTicks } = chartLayout(across, size);
    expect(xTicks[0]?.label).toBe("Dec 1 15:00");
    expect(xTicks.some((t) => /^Dec 2 \d\d:\d\d$/.test(t.label))).toBe(true);
  });

  it("writes month and day when the series spans more than 24 h", () => {
    const { xTicks } = chartLayout(series(168, "1h"), size);
    for (const t of xTicks) expect(t.label).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
  });

  it("writes month and day for daily buckets", () => {
    const { xTicks } = chartLayout(series(30, "1d"), size);
    for (const t of xTicks) expect(t.label).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
  });
});
