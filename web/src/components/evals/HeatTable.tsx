import {
  DIM_LABEL,
  type EvalScorecard,
  heatBucket,
  RATE_DIMS,
  tileText,
} from "../../evals.ts";
import { isTeam, pluginOf } from "../../evals-view.ts";
import type { Route } from "../../route.ts";
import { OriginChip } from "../OriginChip.tsx";
import { RouteLink } from "../RouteLink.tsx";

type Row = { target: string; name: string; card?: EvalScorecard; why?: string };

/**
 * Every agent and team by dimension. Each cell prints its number and n (or a
 * dash); colour only repeats it. A row is a link to that target's Evals tab.
 */
export function HeatTable({
  rows,
  onOpen,
}: {
  rows: Row[];
  onOpen: (r: Route) => void;
}) {
  return (
    <div className="mx-table-wrap">
      <table className="mx-table ev-heat">
        <thead>
          <tr>
            <th scope="col">Agent or team</th>
            {RATE_DIMS.map((d) => (
              <th key={d} scope="col" className="num">
                {DIM_LABEL[d]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const team = isTeam(r.target);
            const id = team ? r.target.slice(5) : r.target;
            const to: Route = {
              view: team ? "teams" : "agents",
              id,
              query: { tab: "evals" },
            };
            return (
              <tr
                key={r.target}
                className={team ? "ev-team-row" : undefined}
                title={r.why}
                onClick={(e) => {
                  // The name link handles its own click (and ctrl/meta/shift); a click
                  // anywhere else in the row opens the same place. A keyboard user
                  // reaches the row through that link: Enter opens it.
                  if ((e.target as HTMLElement).closest("a")) return;
                  onOpen(to);
                }}
              >
                <th scope="row">
                  <RouteLink to={to} onOpen={onOpen} className="ev-row-link">
                    {r.name}
                  </RouteLink>{" "}
                  <OriginChip plugin={pluginOf(r.target) ?? undefined} />
                </th>
                {RATE_DIMS.map((d) => {
                  const rate = r.card?.total[d];
                  if (!r.card?.dimensions.includes(d) || !rate)
                    return (
                      <td key={d} className="num ev-cell-none">
                        —
                      </td>
                    );
                  const bucket = heatBucket(rate.rate, rate.n);
                  return (
                    <td key={d} className={`num ev-cell-${bucket}`}>
                      {rate.n === 0 ? (
                        "—"
                      ) : (
                        <>
                          <span className="ev-cell-value">
                            {tileText(rate, d).value}
                          </span>{" "}
                          <span className="ev-cell-n">n {rate.n}</span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The scale under the table: what the colours repeat. */
export function HeatLegend() {
  return (
    <div className="ev-legend-scale">
      <span className="ev-swatches" aria-hidden="true">
        {["1", "2", "3", "4", "5"].map((b) => (
          <span key={b} className={`ev-swatch ev-cell-${b}`} />
        ))}
        <span className="ev-swatch ev-cell-small" />
      </span>
      <span>0% → 100% · hatched: n &lt; 5</span>
      <p className="ev-empty">
        Every cell shows its number; colour only repeats it. — = no tasks or not
        in the agent's profile. Dashed = judge not calibrated yet.
      </p>
    </div>
  );
}
