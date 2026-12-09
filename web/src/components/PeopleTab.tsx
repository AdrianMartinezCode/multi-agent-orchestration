import { useThreadMetrics } from "../hooks/data.ts";
import { tokens, usd } from "../metrics.ts";
import type { UiState } from "../model.ts";
import { threadPeople, threadTotal } from "../people.ts";
import type { ThreadSummary } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";
import { Avatar, Status } from "./ui.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

type Props = {
  state: UiState;
  thread: string;
  summary: ThreadSummary | undefined;
  /** Opens the existing agent drawer. */
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The details pane's first tab: the agents in this thread with their state and
 * cost, and the thread's total (design step 6). "Open in Metrics" comes with
 * the Metrics view.
 */
export function PeopleTab({
  state,
  thread,
  summary,
  onDetails,
  onError,
}: Props) {
  const { data: metrics } = useThreadMetrics(thread, onError);
  const people = threadPeople(state, thread, summary, metrics);
  const total = threadTotal(state, thread, summary, metrics);
  return (
    <div className="people-tab">
      <h3 className="people-head">
        In this thread · {plural(people.length, "agent")}
      </h3>
      {people.length === 0 ? (
        <p className="empty">No agents in this thread yet.</p>
      ) : (
        <ul className="people-list" aria-label="Agents in this thread">
          {people.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="person-card"
                aria-label={`Open ${p.id}'s details`}
                onClick={() => onDetails(p.id)}
              >
                <Avatar id={p.id} />
                <span className="person-main">
                  <span className="person-top">
                    <span className="name">{p.name}</span>
                    {p.lead && <span className="badge">lead</span>}
                    {p.costUsd !== undefined && (
                      <span className="person-cost num">{usd(p.costUsd)}</span>
                    )}
                  </span>
                  <span className="person-line">
                    {p.team && <span className="muted">{p.team}</span>}
                    <Status state={p.state} />
                  </span>
                  {p.note && (
                    <span className={`person-note ${p.note.tone}`}>
                      {p.note.text}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <section className="thread-total" aria-label="Thread total">
        <h3>Thread total</h3>
        {summary?.workflow && (
          <WorkflowChip workflow={summary.workflow} step={summary.step} link />
        )}
        {total.costUsd !== undefined &&
          (total.budgetUsd !== undefined ? (
            <BudgetMeter spent={total.costUsd} max={total.budgetUsd} />
          ) : (
            <p className="total-cost num">{usd(total.costUsd)}</p>
          ))}
        <p className="meta num">
          {plural(total.turns, "turn")} · {total.failed} failed
        </p>
        <p className="meta num">
          {tokens(total.tokens.input)} in · {tokens(total.tokens.cached)} cached
          · {tokens(total.tokens.output)} out
        </p>
      </section>
    </div>
  );
}
