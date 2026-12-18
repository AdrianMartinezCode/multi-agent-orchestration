import { useContext } from "react";
import { when } from "../format.ts";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import type { BudgetRow, FailureRow } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";
import { AgentOrigin } from "./OriginChip.tsx";
import { RouteLink } from "./RouteLink.tsx";
import { Avatar, Icon } from "./ui.tsx";

/**
 * Failures · N (N is the roll-up's failed turns; the list keeps the newest 50)
 * and the tasks' budgets, side by side.
 */
export function MetricsFailures({
  failures,
  total,
}: {
  failures: FailureRow[];
  total: number;
}) {
  const open = useContext(OpenRouteContext);
  return (
    <section className="mx-panel" aria-labelledby="mx-failures">
      <h3 id="mx-failures">{`Failures · ${total}`}</h3>
      {failures.length === 0 ? (
        <p className="empty">No failures in this range.</p>
      ) : (
        <ul className="mx-failures">
          {failures.map((f) => (
            <li key={`${f.at}:${f.agent}:${f.text}`}>
              <Icon.Alert size={14} aria-hidden="true" />
              <span className="mx-fail-main">
                <span className="mx-fail-top">
                  <Avatar id={f.agent} />
                  <span className="name">{f.agent}</span>
                  <AgentOrigin id={f.agent} />
                  <span className="chip bad">{f.kind}</span>
                  <RouteLink
                    to={{ view: "threads", id: f.thread }}
                    onOpen={open}
                    className="mx-when num"
                    title="Open the thread"
                  >
                    {when(f.at)}
                  </RouteLink>
                </span>
                <span className="mx-fail-text">{f.text}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MetricsBudgets({ budgets }: { budgets: BudgetRow[] }) {
  const open = useContext(OpenRouteContext);
  return (
    <section className="mx-panel" aria-labelledby="mx-budgets">
      <h3 id="mx-budgets">Budgets</h3>
      {budgets.length === 0 ? (
        <p className="empty">No budgets in this range.</p>
      ) : (
        <ul className="mx-budgets">
          {budgets.map((b) => (
            <li key={b.task}>
              <RouteLink
                to={{ view: "tasks", id: b.task }}
                onOpen={open}
                title="Open the task"
              >
                {b.task}
              </RouteLink>
              <BudgetMeter spent={b.costUsd} max={b.budgetUsd} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
