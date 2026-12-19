import { useEffect, useRef, useState } from "react";
import type { VersionMarker } from "../../../../src/contract/evals.ts";
import {
  DIM_LABEL,
  type EvalWeek,
  MIN_N,
  pct,
  RATE_DIMS,
  type RateDim,
  weekLabel,
} from "../../evals.ts";
import { labelledMarks } from "../../evals-view.ts";

// The right margin holds half of the last tick ("14 Dec") and of a sha at the end.
const MARGIN = { top: 22, right: 28, bottom: 40, left: 40 };
// A 7-character sha in the 12px mono tick is about 50px wide.
const SHA_GAP = 56;
const HEIGHT = 220;
const FALLBACK_WIDTH = 640;
const DAY = 86_400_000;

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

type Props = {
  weeks: EvalWeek[];
  dim: RateDim;
  /** Dimensions to choose from; none means no select. */
  dims?: RateDim[];
  onDim?: (d: RateDim) => void;
  versions?: VersionMarker[];
  title?: string;
};

/** Pass rate by week: a line, a 95% whisker at each point, hollow points under 5 tasks, n under each tick. */
export function RateChart({
  weeks,
  dim,
  dims = [...RATE_DIMS],
  onDim,
  versions = [],
  title = "Pass rate by week",
}: Props) {
  const [ref, width] = useWidth();
  const tasks = weeks.reduce((n, w) => n + w.tasks, 0);
  const enough = tasks >= MIN_N && weeks.length >= 2;
  const plot = {
    width: Math.max(width - MARGIN.left - MARGIN.right, 80),
    height: HEIGHT - MARGIN.top - MARGIN.bottom,
  };
  const first = weeks[0] ? Date.parse(`${weeks[0].week}T00:00:00Z`) : 0;
  const last = weeks.at(-1)
    ? Date.parse(`${weeks.at(-1)?.week}T00:00:00Z`)
    : first;
  const x = (ms: number) =>
    last === first
      ? plot.width / 2
      : ((ms - first) / (last - first)) * plot.width;
  const y = (r: number) => plot.height - r * plot.height;
  const points = weeks.flatMap((w) => {
    const r = w[dim];
    return r && r.rate !== null
      ? [{ w, r, x: x(Date.parse(`${w.week}T00:00:00Z`)) }]
      : [];
  });
  // A narrow chart keeps the first, the middle and the last tick.
  const ticks =
    plot.width < 400
      ? weeks.filter(
          (_, i) =>
            i === 0 ||
            i === weeks.length - 1 ||
            i === Math.floor((weeks.length - 1) / 2),
        )
      : weeks;
  const marks = versions
    .map((v) => ({ ...v, ms: Date.parse(v.date) }))
    .filter((v) => v.ms >= first - 7 * DAY && v.ms <= last + 7 * DAY)
    .map((v) => ({ ...v, x: Math.min(Math.max(x(v.ms), 0), plot.width) }));
  const named = labelledMarks(
    marks.map((m) => m.x),
    SHA_GAP,
  );
  return (
    <figure className="ev-chart">
      <figcaption>
        <h3>{title}</h3>
        {onDim && (
          <label className="ev-dim-select">
            <span className="ev-visually-hidden">Dimension</span>
            <select
              value={dim}
              onChange={(e) => onDim(e.target.value as RateDim)}
            >
              {dims.map((d) => (
                <option key={d} value={d}>
                  {DIM_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="ev-legend">
          <span>pass rate</span>
          <span>95% interval</span>
          <span>fewer than 5 tasks</span>
        </span>
      </figcaption>
      {!enough ? (
        <p className="ev-empty">
          <strong>Not enough tasks to plot.</strong> The chart appears from 5
          tasks over at least 2 weeks. So far: {tasks} task
          {tasks === 1 ? "" : "s"} in {weeks.length} week
          {weeks.length === 1 ? "" : "s"}.
        </p>
      ) : (
        <>
          <div ref={ref} className="ev-chart-box">
            <svg
              role="img"
              aria-label={`${title}: ${DIM_LABEL[dim]}, ${points.length} weeks, ${tasks} tasks`}
              width={width}
              height={HEIGHT}
              viewBox={`0 0 ${width} ${HEIGHT}`}
            >
              <g transform={`translate(${MARGIN.left} ${MARGIN.top})`}>
                {[0, 0.5, 1].map((t) => (
                  <g key={t}>
                    <line
                      className="ev-grid"
                      x1={0}
                      x2={plot.width}
                      y1={y(t)}
                      y2={y(t)}
                    />
                    <text
                      className="ev-tick"
                      x={-8}
                      y={y(t)}
                      textAnchor="end"
                      dy="0.32em"
                    >
                      {pct(t)}%
                    </text>
                  </g>
                ))}
                {marks.map((m, i) => (
                  <g key={m.sha}>
                    <line
                      className="ev-version"
                      x1={m.x}
                      x2={m.x}
                      y1={-8}
                      y2={plot.height}
                    >
                      <title>{`${m.sha.slice(0, 7)} ${m.subject}`}</title>
                    </line>
                    {named[i] && (
                      <text
                        className="ev-tick mono"
                        x={m.x}
                        y={-10}
                        textAnchor="middle"
                      >
                        {m.sha.slice(0, 7)}
                        <title>{m.subject}</title>
                      </text>
                    )}
                  </g>
                ))}
                {points.map((p) => {
                  const lo = p.r.low ?? 0;
                  const hi = p.r.high ?? 1;
                  return (
                    <line
                      key={`ci-${p.w.week}`}
                      className="ev-whisker"
                      x1={p.x}
                      x2={p.x}
                      y1={y(lo)}
                      y2={y(hi)}
                    />
                  );
                })}
                <polyline
                  className="ev-line"
                  points={points
                    .map((p) => `${p.x},${y(p.r.rate as number)}`)
                    .join(" ")}
                />
                {points.map((p) => (
                  <circle
                    key={p.w.week}
                    className={`ev-point${p.r.n < MIN_N ? " hollow" : ""}`}
                    cx={p.x}
                    cy={y(p.r.rate as number)}
                    r={3.5}
                  >
                    <title>{`${weekLabel(p.w.week)} · ${p.r.pass} of ${p.r.n} · ${pct(p.r.rate as number)}%`}</title>
                  </circle>
                ))}
                {ticks.map((w) => {
                  const px = x(Date.parse(`${w.week}T00:00:00Z`));
                  return (
                    <g key={w.week}>
                      <text
                        className="ev-tick"
                        x={px}
                        y={plot.height + 16}
                        textAnchor="middle"
                      >
                        {weekLabel(w.week)}
                      </text>
                      <text
                        className="ev-tick n"
                        x={px}
                        y={plot.height + 32}
                        textAnchor="middle"
                      >
                        n {w[dim]?.n ?? 0}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
          {marks.length > 0 && (
            <ul className="ev-versions" aria-label="Versions">
              {marks.map((m) => (
                <li key={m.sha}>
                  <code className="mono">{m.sha.slice(0, 7)}</code> {m.subject}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </figure>
  );
}
