import { useState } from "react";
import { api } from "../../api.ts";
import {
  changeText,
  type EvalRun,
  type EvalRunView,
  money,
  pairedChange,
  passKText,
  pct,
  runBefore,
  runTotals,
  stamp,
} from "../../evals.ts";
import { pluginOf } from "../../evals-view.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import type { Route } from "../../route.ts";
import { OriginChip } from "../OriginChip.tsx";
import { RouteLink } from "../RouteLink.tsx";
import { ErrorBox, Loading } from "./ErrorBox.tsx";

/** The newest runs get their numbers; each one is a request. */
const READ = 30;

type Props = {
  /** Keeps the runs the page's Team, Source and range select. */
  keep: (r: EvalRun) => boolean;
  nameOf: (target: string) => string;
  query: Record<string, string> | undefined;
  onRoute: (r: Route) => void;
};

/** `/evals/runs`: suite runs, newest first, from `GET /api/evals/runs`. */
export function RunsList({ keep, nameOf, query, onRoute }: Props) {
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(async () => {
    const { runs } = await api.evalRuns();
    const views = await Promise.all(
      runs.slice(0, READ).map((r) => api.evalRun(r.id).catch(() => null)),
    );
    return {
      runs,
      views: new Map(
        views.flatMap((v) => (v ? ([[v.run.id, v]] as const) : [])),
      ),
    };
  }, `evals-runs:${tries}`);
  if (error !== "" && !data) {
    return <ErrorBox error={error} onRetry={() => setTries((n) => n + 1)} />;
  }
  if (!data) return <Loading />;
  const runs = data.runs.filter(keep);
  // "All runs ›" opens this list for one target: say so, and offer the way out.
  const target = query?.target;
  const filter = target ? (
    <p className="ev-filters">
      <span className="ev-chip ev-filter">
        Target: {nameOf(target)}
        <button
          type="button"
          aria-label="Clear target filter"
          onClick={() => {
            const { target: _, ...rest } = query ?? {};
            onRoute({
              view: "evals",
              id: "runs",
              ...(Object.keys(rest).length > 0 && { query: rest }),
            });
          }}
        >
          ×
        </button>
      </span>
    </p>
  ) : null;
  if (runs.length === 0) {
    return (
      <>
        {filter}
        <p className="ev-empty ev-card">
          <strong>No suite runs yet.</strong> Suite runs are started from the
          CLI: <code>pnpm cli evals run &lt;target&gt;</code>.
        </p>
      </>
    );
  }
  const read = (r: EvalRun): EvalRunView | undefined => data.views.get(r.id);
  return (
    <>
      {filter}
      <div className="mx-table-wrap">
        <table className="mx-table ev-runs">
          <thead>
            <tr>
              <th scope="col">Target</th>
              <th scope="col">Suite</th>
              <th scope="col" className="num">
                pass@1
              </th>
              <th scope="col" className="num">
                pass^k
              </th>
              <th scope="col">Change</th>
              <th scope="col" className="num">
                Cost
              </th>
              <th scope="col">Started</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const v = read(r);
              const totals = v && runTotals(v);
              const prev = runBefore(data.runs, r);
              const prevView = prev && read(prev);
              const to: Route = {
                view: "evals",
                id: "runs",
                sub: r.id,
                ...(query && { query }),
              };
              return (
                <tr
                  key={r.id}
                  onClick={(e) => {
                    // The name link handles its own click (and ctrl/meta/shift); a click
                    // anywhere else in the row opens the same run. A keyboard user
                    // reaches the row through that link: one tab stop, Enter opens it.
                    if ((e.target as HTMLElement).closest("a")) return;
                    onRoute(to);
                  }}
                >
                  <th scope="row">
                    <RouteLink to={to} onOpen={onRoute} className="ev-row-link">
                      {nameOf(r.target)}
                    </RouteLink>{" "}
                    <OriginChip plugin={pluginOf(r.target) ?? undefined} />
                  </th>
                  <td>
                    {r.suite} <span className="ev-chip">{r.kind}</span>
                    <br />
                    <span className="ev-run-id">{r.id}</span>
                  </td>
                  <td className="num">
                    {totals ? (
                      <>
                        {totals.n >= 5 && v?.passAt1 != null
                          ? `${pct(v.passAt1)}%`
                          : `${totals.c} of ${totals.n}`}
                        <br />
                        <span className="ev-cell-n">n {totals.n}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="num">
                    {totals ? (
                      <>
                        {passKText(totals.allPass, totals.cases).value}
                        <br />
                        <span className="ev-cell-n">
                          {passKText(totals.allPass, totals.cases).sub}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {!prev
                      ? "first run"
                      : v && prevView
                        ? changeText(pairedChange(v, prevView))
                        : "—"}
                  </td>
                  <td className="num">{money(r.costUsd)}</td>
                  <td>{stamp(r.startedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
