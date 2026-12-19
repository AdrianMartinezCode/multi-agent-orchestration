import { useState } from "react";
import { api } from "../../api.ts";
import {
  changeText,
  money,
  pairedChange,
  rateFrom,
  runBefore,
  runTotals,
  shortSha,
  stamp,
  tileText,
} from "../../evals.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";
import { ErrorBox, Loading } from "./ErrorBox.tsx";
import { RunGrid } from "./RunGrid.tsx";

const minutes = (from: string, to: string | null) => {
  if (!to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return ms < 60_000 ? "under 1 min" : `${Math.round(ms / 60_000)} min`;
};

type Props = {
  id: string;
  nameOf: (target: string) => string;
  query: Record<string, string> | undefined;
  onRoute: (r: Route) => void;
};

/** `/evals/runs/<id>`: every case against every trial, with the change since the run before. */
export function RunDetail({ id, nameOf, query, onRoute }: Props) {
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(async () => {
    const view = await api.evalRun(id);
    // The run before is a comparison, not the page: its failure leaves the page whole.
    const before = await (async () => {
      try {
        const { runs } = await api.evalRuns(view.run.target);
        const prev = runBefore(runs, view.run);
        return prev ? await api.evalRun(prev.id) : null;
      } catch {
        return null;
      }
    })();
    return { view, before };
  }, `evals-run:${id}:${tries}`);
  const back = (
    <RouteLink
      to={{ view: "evals", id: "runs", ...(query && { query }) }}
      onOpen={onRoute}
      className="ev-back"
    >
      ‹ Runs
    </RouteLink>
  );
  if (error !== "" && !data) {
    return (
      <>
        {back}
        <ErrorBox error={error} onRetry={() => setTries((n) => n + 1)} />
      </>
    );
  }
  if (!data) return <Loading />;
  const { view, before } = data;
  const run = view.run;
  const change = pairedChange(view, before);
  const totals = runTotals(view);
  const one = tileText(rateFrom(totals.c, totals.n), "pass");
  const all = tileText(rateFrom(totals.allPass, totals.cases), "pass");
  const took = minutes(run.startedAt, run.endedAt);
  const tile = (label: string, value: string, sub: string, key = label) => (
    <section key={key} className="ev-tile" aria-label={label}>
      <p className="ev-tile-key">{label}</p>
      <p className={`ev-tile-value${value.length > 12 ? " words" : ""}`}>
        {value}
      </p>
      <p className="ev-tile-sub">{sub}</p>
    </section>
  );
  return (
    <div className="ev-run">
      {back}
      <h2>
        {nameOf(run.target)} · {run.suite} suite
      </h2>
      <p className="ev-run-meta" data-testid="run-meta">
        <span className="ev-run-id">{run.id}</span>
        <span>
          version {shortSha(run.gitSha)} ({run.dirty ? "dirty" : "clean"})
        </span>
        <span>{run.trials} trials per case</span>
        <span>started by {run.createdBy}</span>
        <span>{stamp(run.startedAt)}</span>
        {took && <span>{took}</span>}
        <span className="ev-chip">{run.status}</span>
      </p>
      <div className="ev-tiles ev-run-tiles">
        {tile("pass@1", one.value, one.sub)}
        {tile(
          `pass^${run.trials}`,
          all.value,
          `cases that pass every trial · ${all.sub}`,
        )}
        {tile(
          before ? `Against ${before.run.id}` : "Against the run before",
          change ? changeText(change) : "first run",
          before ? "cases by pass^k" : "no earlier run of this suite",
        )}
        {tile(
          "Cost",
          money(view.costUsd),
          view.policy.n > 0
            ? `policy ${view.policy.pass} of ${view.policy.n} · ${view.policy.totalDenials} denials`
            : `${totals.n} trials ran${view.skipped > 0 ? ` · ${view.skipped} skipped` : ""}`,
        )}
      </div>
      {view.cases.length === 0 ? (
        <p className="ev-empty ev-card">No trial has finished yet.</p>
      ) : (
        <RunGrid
          view={view}
          change={change}
          beforeId={before?.run.id}
          onOpen={onRoute}
        />
      )}
    </div>
  );
}
