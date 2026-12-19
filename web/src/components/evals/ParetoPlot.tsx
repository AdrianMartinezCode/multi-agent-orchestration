import { pct } from "../../evals.ts";
import type { Dot } from "../../evals-view.ts";
import { pluginOf } from "../../evals-view.ts";
import type { Route } from "../../route.ts";

const W = 560;
const H = 280;
const M = { top: 16, right: 24, bottom: 36, left: 44 };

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
  const x = (c: number) => (c / maxCost) * (W - M.left - M.right);
  const y = (r: number) => (1 - r) * (H - M.top - M.bottom);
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
          <text
            className="ev-tick"
            x={(W - M.left - M.right) / 2}
            y={H - M.top - 4}
            textAnchor="middle"
          >
            cost per success ($)
          </text>
          {line.length > 1 && (
            <polyline className="ev-frontier" points={line.join(" ")} />
          )}
          {dots.map((d) => {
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
                  x={x(d.cost) + 8}
                  y={y(d.rate)}
                  dy="0.32em"
                >
                  {nameOf(d.target)}
                </text>
                <title>{`${nameOf(d.target)} · ${pct(d.rate)}% · $${d.cost.toFixed(2)} per success`}</title>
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
