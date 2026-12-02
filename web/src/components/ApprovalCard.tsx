import { useState } from "react";
import { approvalWhat } from "../rows.ts";
import type { Approval } from "../wire.ts";
import { Avatar } from "./ui.tsx";

type Props = {
  approval: Approval;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  /** Omitted inside the chat, where the thread is the one shown. */
  onSelect?: (thread: string) => void;
};

/** An action the gate asked the human about (ADR 0037): approve once, or reject with a reason. */
export function ApprovalCard({ approval: a, onDecide, onSelect }: Props) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <section
      className="card needs approval"
      aria-label={`approval ${a.id} for ${a.agent}`}
    >
      <div className="card-head">
        <Avatar id={a.agent} />
        <span>
          <b>{a.agent}</b> wants to run
        </span>
        <span className="mono muted">{a.id}</span>
      </div>
      <div className="what mono">{approvalWhat(a)}</div>
      <details className="args">
        <summary>Arguments · asked by {a.rule.replace(/\/\d+$/, "")}</summary>
        <pre>{JSON.stringify(a.args, null, 2)}</pre>
      </details>
      {rejecting && (
        <label className="field">
          Reason for rejecting (optional)
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter")
                onDecide(a.id, false, reason.trim() || undefined);
              if (e.key === "Escape") setRejecting(false);
            }}
          />
        </label>
      )}
      <div className="card-foot">
        {onSelect ? (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onSelect(a.thread)}
          >
            Open thread {a.thread}
          </button>
        ) : (
          <span />
        )}
        <span className="actions">
          {rejecting ? (
            <>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setRejecting(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  onDecide(a.id, false, reason.trim() || undefined)
                }
              >
                Reject
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setRejecting(true)}
              >
                Reject…
              </button>
              <button
                type="button"
                className="btn ok"
                onClick={() => onDecide(a.id, true)}
              >
                Approve
              </button>
            </>
          )}
        </span>
      </div>
    </section>
  );
}
