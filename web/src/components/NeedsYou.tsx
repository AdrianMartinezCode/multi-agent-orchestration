import type { UiState } from "../model.ts";
import { approvalWhat } from "../rows.ts";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";

type Props = {
  state: UiState;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  onAnswer: (id: string, answer: Answer) => void;
  onSelect: (thread: string) => void;
};

/** Pending questions and approvals, oldest first (ADR 0037, 0055). */
export function NeedsYou({ state, onDecide, onAnswer, onSelect }: Props) {
  if (state.approvals.length === 0 && state.questions.length === 0) {
    return null;
  }
  const reject = (id: string) => {
    const reason = window.prompt("Reason for rejecting (optional)", "");
    if (reason !== null) onDecide(id, false, reason.trim() || undefined);
  };
  return (
    <section className="needs-you" aria-label="Needs you">
      <h2>Needs you</h2>
      {state.questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          onAnswer={onAnswer}
          onSelect={onSelect}
        />
      ))}
      {state.approvals.map((a) => (
        <div key={a.id} className="card approval">
          <div className="top">
            <span className="name">{a.agent}</span>
            <span className="meta">
              {a.id} · {a.rule.replace(/\/\d+$/, "")}
            </span>
          </div>
          <div className="what">{approvalWhat(a)}</div>
          <div className="input">{JSON.stringify(a.args, null, 2)}</div>
          <div className="meta">
            <button
              type="button"
              className="link"
              onClick={() => onSelect(a.thread)}
            >
              thread {a.thread}
            </button>
          </div>
          <div className="actions">
            <button
              type="button"
              className="approve"
              onClick={() => onDecide(a.id, true)}
            >
              Approve
            </button>
            <button
              type="button"
              className="reject"
              onClick={() => reject(a.id)}
            >
              Reject
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
