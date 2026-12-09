import type { Approval, Question } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";

type Props = {
  description?: string;
  /** Agents this one can message. */
  reaches: string[];
  /** `max_budget_usd`, per task. */
  maxBudgetUsd?: number;
  /** Spent by the agent's costliest open task, or 0. */
  spentUsd: number;
  /** What waits for the human, read from the same state as the cards. */
  questions: Question[];
  approvals: Approval[];
};

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The agent in plain sections (ADR 0110); the raw definition sits behind a disclosure. */
export function AgentSections({
  description,
  reaches,
  maxBudgetUsd,
  spentUsd,
  questions,
  approvals,
}: Props) {
  const waiting = [
    questions.length > 0 && count(questions.length, "question", "questions"),
    approvals.length > 0 && count(approvals.length, "approval", "approvals"),
  ].filter(Boolean);
  return (
    <div className="agent-sections">
      <section className="card" aria-label="Role">
        <h3>Role</h3>
        <p>{description ?? "No description."}</p>
      </section>
      <section className="card" aria-label="Can talk to">
        <h3>Can talk to</h3>
        <p>{reaches.join(", ") || "nobody"}</p>
      </section>
      <section className="card" aria-label="Budget">
        <h3>Budget</h3>
        {maxBudgetUsd === undefined ? (
          <p className="hint">No limit set.</p>
        ) : (
          <>
            <BudgetMeter spent={spentUsd} max={maxBudgetUsd} />
            <p className="hint">per task</p>
          </>
        )}
      </section>
      <section className="card" aria-label="Waiting on you">
        <h3>Waiting on you</h3>
        <p>{waiting.length > 0 ? waiting.join(", ") : "Nothing waiting."}</p>
      </section>
    </div>
  );
}
