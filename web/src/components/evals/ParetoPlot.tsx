import { pct } from "../../evals.ts";
import type { Dot } from "../../evals-view.ts";
import { costTicks, placeLabels, pluginOf } from "../../evals-view.ts";
import type { Route } from "../../route.ts";

const W = 560;
const H = 280;
const M = { top: 16, right: 24, bottom: 44, left: 44 };

type Props = {
  dots: Dot[];
  /** The team index of each agent, for its series colour. */
  seriesOf: (agent: string) => number;
  nameOf: (agent: string) => string;
  onOpen: (r: Route) => void;
};

/** Cost per success ($, x) against success (%, y): one labelled point per agent with n ≥ 5. */
export function ParetoPlot({ dots, seriesOf, nameOf, onOpen }: Props) {
  const maxCost = Math.max(...dots.map((d) => d.cost), 0.01) * 1.15;
  const PW = W - M.left - M.right;
  const PH = H - M.top - M.bottom;
  const x = (c: number) => (c / maxCost) * PW;
  const y = (r: number) => (1 - r) * PH;
  const labels = placeLabels(
    dots.map((d) => ({ x: x(d.cost), y: y(d.rate), text: nameOf(d.target) })),
    {
      left: -M.left + 4,
      right: PW + M.right - 2,
      top: -M.top + 2,
      bottom: PH + 4,
    },
  );
  const line = dots
    .filter((d) => d.frontier)
    .sort((a, b) => a.cost - b.cost)
    .flatMap((d, i, all) => {
      const prev = all[i - 1];
      return prev
        ? [`${x(d.cost)},${y(prev.rate)}`, `${x(d.cost)},${y(d.rate)}`]
        : [`${x(d.cost)},${y(d.rate)}`];
    });
  return (
    <figure className="ev-chart ev-pareto">
      <svg
        role="img"
        aria-label="Cost per success against success, one point per agent"
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
      >
        <g transform={`translate(${M.left} ${M.top})`}>
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line
                className="ev-grid"
                x1={0}
                x2={W - M.left - M.right}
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
          {costTicks(maxCost).map((c) => (
            <g key={c}>
              <line
                className="ev-grid"
                x1={x(c)}
                x2={x(c)}
                y1={PH}
                y2={PH + 4}
              />
              <text
                className="ev-tick"
                x={x(c)}
                y={PH + 16}
                textAnchor="middle"
              >
                {`$${c}`}
              </text>
            </g>
          ))}
          <text className="ev-tick" x={PW / 2} y={PH + 34} textAnchor="middle">
            cost per success ($)
          </text>
          {line.length > 1 && (
            <polyline className="ev-frontier" points={line.join(" ")} />
          )}
          {dots.map((d, i) => {
            const label = labels[i] as (typeof labels)[number];
            const alt = `${nameOf(d.target)}: ${pct(d.rate)}% success, $${d.cost.toFixed(2)} per success`;
            const plugin = pluginOf(d.target) !== null;
            const cls = plugin ? "plugin" : `s${(seriesOf(d.target) % 4) + 1}`;
            const to: Route = {
              view: "agents",
              id: d.target,
              query: { tab: "evals" },
            };
            return (
              <a
                key={d.target}
                href={`/agents/${encodeURIComponent(d.target)}?tab=evals`}
                className={`ev-dot ${cls}`}
                tabIndex={0}
                aria-label={alt}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
                    return;
                  e.preventDefault();
                  onOpen(to);
                }}
              >
                <circle cx={x(d.cost)} cy={y(d.rate)} r={5} />
                <text
                  className="ev-tick label"
                  x={label.x}
                  y={label.y}
                  textAnchor={label.anchor}
                  dy="0.32em"
                >
                  {nameOf(d.target)}
                </text>
                <title>{alt}</title>
              </a>
            );
          })}
        </g>
      </svg>
      <figcaption className="ev-empty">
        One point per agent, n ≥ 5. Dashed line: best trade-off.
      </figcaption>
    </figure>
  );
}
