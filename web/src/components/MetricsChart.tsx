import { useEffect, useRef, useState } from "react";
import { when } from "../format.ts";
import { usd } from "../metrics.ts";
import { chartLayout, chartTitle, type Range } from "../metrics-view.ts";
import type { SeriesPoint } from "../wire.ts";

const MARGIN = { top: 8, right: 8, bottom: 24, left: 52 };
const HEIGHT = 200;
const FALLBACK_WIDTH = 640;

/** The width of the element, followed as it resizes (jsdom has no layout: a default). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Cost per bucket as plain SVG bars: a dollar axis, 5–7 time ticks, and the
 * windows with a failed turn in red (the legend says so, the bar's title too).
 */
export function MetricsChart({
  series,
  range,
}: {
  series: SeriesPoint[];
  range: Range;
}) {
  const [ref, width] = useWidth();
  const plot = {
    width: Math.max(width - MARGIN.left - MARGIN.right, 80),
    height: HEIGHT - MARGIN.top - MARGIN.bottom,
  };
  const layout = chartLayout(series, plot);
  const { bars, yTicks } = layout;
  // On a narrow chart the labels would run together: keep the first, the middle and the last.
  const { xTicks: all } = layout;
  const xTicks =
    plot.width < 400
      ? all.filter(
          (_, i) =>
            i === 0 ||
            i === all.length - 1 ||
            i === Math.floor((all.length - 1) / 2),
        )
      : all;
  const failedWindows = bars.filter((b) => b.failed).length;
  const total = series.reduce((n, p) => n + p.costUsd, 0);
  const label = `${chartTitle(range)}: ${usd(total)} in ${series.length} windows, ${
    failedWindows === 0
      ? "none with a failed turn"
      : `${failedWindows} with a failed turn`
  }`;
  return (
    <figure className="mx-chart">
      <figcaption>
        <h3>{chartTitle(range)}</h3>
        <span className="mx-legend">
          <span className="swatch" aria-hidden="true" /> red: windows with a
          failed turn
        </span>
      </figcaption>
      {series.length === 0 ? (
        <p className="empty">No turns in this range.</p>
      ) : (
        <div ref={ref} className="mx-chart-box">
          <svg
            role="img"
            aria-label={label}
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
          >
            <g transform={`translate(${MARGIN.left} ${MARGIN.top})`}>
              {yTicks.map((t) => (
                <g key={t.label}>
                  <line
                    className="grid"
                    x1={0}
                    x2={plot.width}
                    y1={t.y}
                    y2={t.y}
                  />
                  <text
                    className="tick"
                    x={-8}
                    y={t.y}
                    textAnchor="end"
                    dy="0.32em"
                  >
                    {t.label}
                  </text>
                </g>
              ))}
              {bars.map((b) => (
                <rect
                  key={b.at}
                  className={b.failed ? "bar failed" : "bar"}
                  x={b.x}
                  y={b.y}
                  width={b.width}
                  height={b.height}
                >
                  <title>
                    {`${when(b.at)} · ${usd(b.costUsd)} · ${b.turns} turn${b.turns === 1 ? "" : "s"}${b.failed ? " · failed turn in this window" : ""}`}
                  </title>
                </rect>
              ))}
              {xTicks.map((t) => (
                <text
                  key={`${t.x}`}
                  className="tick"
                  x={t.x}
                  y={plot.height + 16}
                  // The last label ends at its bar, so the picture does not cut it.
                  textAnchor={t.x > plot.width - 28 ? "end" : "middle"}
                >
                  {t.label}
                </text>
              ))}
            </g>
          </svg>
        </div>
      )}
    </figure>
  );
}
