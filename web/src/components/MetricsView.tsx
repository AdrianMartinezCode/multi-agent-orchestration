import { useContext, useState } from "react";
import { api } from "../api.ts";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import { useFetched } from "../hooks/useFetched.ts";
import { bucketOf, RANGES, type Range } from "../metrics-view.ts";
import { plainTitle } from "../thread.ts";
import type { ThreadSummary } from "../wire.ts";
import { MetricsAgents } from "./MetricsAgents.tsx";
import { MetricsChart } from "./MetricsChart.tsx";
import { MetricsBudgets, MetricsFailures } from "./MetricsLists.tsx";
import { MetricsSummary } from "./MetricsSummary.tsx";
import { Icon } from "./ui.tsx";

type Props = {
  /** `all`, `thread:<id>`, `agent:<id>` or `task:<id>`. */
  scope: string;
  range: Range;
  threads: ThreadSummary[];
  /** Ids of the agents the page knows, for the scope select. */
  agents: string[];
};

const threadOf = (scope: string) =>
  scope.startsWith("thread:") ? scope.slice("thread:".length) : undefined;

function Controls({
  scope,
  range,
  threads,
  agents,
}: Omit<Props, "range"> & { range: Range }) {
  const go = useContext(OpenRouteContext);
  const to = (next: { scope?: string; since?: Range }) =>
    go({
      view: "metrics",
      id: null,
      query: { scope: next.scope ?? scope, since: next.since ?? range },
    });
  const known =
    scope === "all" ||
    threads.some((t) => scope === `thread:${t.id}`) ||
    agents.some((a) => scope === `agent:${a}`);
  return (
    <div className="mx-controls">
      <h2>Metrics</h2>
      <label className="mx-scope">
        <span>Scope</span>
        <select value={scope} onChange={(e) => to({ scope: e.target.value })}>
          <option value="all">All threads</option>
          {threads.map((t) => (
            <option key={t.id} value={`thread:${t.id}`}>
              {t.title ? plainTitle(t.title) : t.id}
            </option>
          ))}
          {agents.map((a) => (
            <option key={a} value={`agent:${a}`}>
              {a}
            </option>
          ))}
          {!known && <option value={scope}>{scope}</option>}
        </select>
      </label>
      <div className="mx-range" role="radiogroup" aria-label="Range">
        {/* Native radios: one tab stop, the arrow keys move the choice. */}
        {RANGES.map((r) => (
          <label key={r} className={r === range ? "on" : undefined}>
            <input
              type="radio"
              name="metrics-range"
              aria-label={r}
              checked={r === range}
              onChange={() => to({ since: r })}
            />
            {r}
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * Metrics: the scope and range in the address, the summary strip, cost per
 * window, failures and budgets, and a table per agent that opens into its
 * turns (redesign step 13).
 */
export function MetricsView(props: Props) {
  const { scope, range } = props;
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(
    () =>
      api.metrics({
        by: "agent",
        scope,
        since: range,
        bucket: bucketOf(range),
      }),
    `metrics:${scope}:${range}:${tries}`,
  );
  return (
    <div className="metrics-view">
      <Controls {...props} />
      {error !== "" && (
        <div className="mx-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{`Could not load metrics: ${error}`}</p>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setTries((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {(data || error === "") && (
        <MetricsSummary
          summary={data?.summary ?? null}
          {...(data && { rowCosts: data.rows.map((r) => r.costUsd) })}
        />
      )}
      {data && (
        <>
          <MetricsChart series={data.series ?? []} range={range} />
          <div className="mx-pair">
            <MetricsFailures
              failures={data.failures ?? []}
              total={data.summary.failedTurns}
            />
            <MetricsBudgets budgets={data.budgets ?? []} />
          </div>
          <MetricsAgents
            rows={data.rows}
            since={range}
            thread={threadOf(scope)}
          />
        </>
      )}
    </div>
  );
}
