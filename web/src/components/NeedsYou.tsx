import type { UiState } from "../model.ts";
import { approvalWhat } from "../rows.ts";

type Props = {
  state: UiState;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  onSelect: (thread: string) => void;
};

/** Pending approvals, oldest first, with approve and reject (ADR 0037). */
export function NeedsYou({ state, onDecide, onSelect }: Props) {
  if (state.approvals.length === 0) return null;
  const reject = (id: string) => {
    const reason = window.prompt("Reason for rejecting (optional)", "");
    if (reason !== null) onDecide(id, false, reason.trim() || undefined);
  };
  return (
    <section className="needs-you" aria-label="Needs you">
      <h2>Needs you</h2>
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
