import { useState } from "react";
import { shortPath } from "../format.ts";
import { usePending } from "../hooks/usePending.ts";
import { approvalWhat, toolSubject } from "../rows.ts";
import { ruleWords } from "../rule-words.ts";
import type { Approval } from "../wire.ts";
import { Avatar, ignoreDoubleClick } from "./ui.tsx";

type Props = {
  approval: Approval;
  /** A returned promise keeps the buttons off until it settles. */
  onDecide: (id: string, approve: boolean, reason?: string) => unknown;
  /** Omitted inside the chat, where the thread is the one shown. */
  onSelect?: (thread: string) => void;
};

/** Repo and branch of a `git push <remote> <branch>` command, from its arguments. */
function pushOf(a: Approval): { repo?: string; branch?: string } | undefined {
  const parts = toolSubject(a.args).split(/\s+/);
  const at = parts.indexOf("push");
  if (parts[0] !== "git" || at < 0) return undefined;
  const words = parts.slice(at + 1).filter((p) => !p.startsWith("-"));
  const dir = a.args.cwd;
  const repo = typeof dir === "string" ? shortPath(dir) : words[0];
  const branch = words[1]?.replace(/^.*:/, "");
  return { ...(repo && { repo }), ...(branch && { branch }) };
}

/** "push", "write" or "run": what the agent wants, in a word. */
export function approvalVerb(a: Approval): string {
  if (pushOf(a)) return "push";
  if (/^tool:(Write|Edit|NotebookEdit)$/.test(a.action)) return "write";
  return a.action === "send_message" ? "send a message" : "run";
}

/** An action the gate asked the human about (ADR 0037): approve once, or reject with a reason. */
export function ApprovalCard({ approval: a, onDecide, onSelect }: Props) {
  const push = pushOf(a);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, run] = usePending();
  const reject = () =>
    run(() => onDecide(a.id, false, reason.trim() || undefined));
  return (
    <section
      id={`approval-${a.id}`}
      tabIndex={-1}
      className="card needs approval"
      aria-label={`approval for ${a.agent}`}
      onClickCapture={ignoreDoubleClick}
    >
      <h4 className="card-head" tabIndex={-1}>
        <Avatar id={a.agent} />
        <span>
          <b>{a.agent}</b> wants to {approvalVerb(a)}
        </span>
      </h4>
      <dl className="facts">
        {push?.repo && (
          <>
            <dt>Repo</dt>
            <dd className="mono">{push.repo}</dd>
          </>
        )}
        {push?.branch && (
          <>
            <dt>Branch</dt>
            <dd className="mono">{push.branch}</dd>
          </>
        )}
        <dt>Why ask</dt>
        <dd>{ruleWords(a.rule)}</dd>
      </dl>
      <details className="args">
        <summary>Full command and rule</summary>
        <div className="what mono">{approvalWhat(a)}</div>
        <p className="muted">
          Asked by <span className="mono">{a.rule.replace(/\/\d+$/, "")}</span>{" "}
          · <span className="mono">{a.id}</span>
        </p>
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
              if (e.key === "Enter") reject();
              if (e.key === "Escape") {
                // Only the rejection is cancelled: a drawer must not close too.
                e.stopPropagation();
                setRejecting(false);
              }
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
                disabled={busy}
                onClick={reject}
              >
                Reject
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setRejecting(true)}
              >
                Reject…
              </button>
              <button
                type="button"
                className="btn ok"
                disabled={busy}
                onClick={() => run(() => onDecide(a.id, true))}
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
