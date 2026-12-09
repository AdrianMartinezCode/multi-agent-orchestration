import { money } from "../format.ts";
import type { Approval, Question } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";

type Props = {
  description?: string;
  /** Agents this one can message. */
  reaches: string[];
  /** Agents it hands tasks to, in words. */
  handsTo?: string;
  /** `max_budget_usd`, per task. */
  maxBudgetUsd?: number;
  /** The agent's costliest open task: its spend and its own limit. */
  openTask?: { spent: number; max?: number };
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
  handsTo = "nobody",
  maxBudgetUsd,
  openTask,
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
        <p>Messages: {reaches.join(", ") || "nobody"}</p>
        <p>Hands tasks to: {handsTo}</p>
      </section>
      <section className="card" aria-label="Budget">
        <h3>Budget</h3>
        {openTask ? (
          <>
            <BudgetMeter
              spent={openTask.spent}
              max={openTask.max ?? maxBudgetUsd}
            />
            <p className="hint">open task</p>
          </>
        ) : (
          <>
            <p className="hint">No open task.</p>
            {maxBudgetUsd !== undefined && (
              <p className="hint">Limit {money(maxBudgetUsd)} per task.</p>
            )}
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
