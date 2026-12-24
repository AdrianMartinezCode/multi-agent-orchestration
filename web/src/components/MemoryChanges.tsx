import { useState } from "react";
import { api } from "../api.ts";
import type { MemoryChange } from "../memory-types.ts";

type Props = {
  /** The pending changes of `GET /api/memory/changes`. */
  changes: MemoryChange[];
  /** Loads the list and the notes again after Confirm or Reject. */
  onDone: () => void;
};

/**
 * Edits and deletes outside sessions proposed to agents' notes (ADR 0169). A
 * change does nothing until the human clicks Confirm on that one change.
 */
export function MemoryChanges({ changes, onDone }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (changes.length === 0) return null;

  const act = async (id: string, run: () => Promise<unknown>) => {
    setBusy(id);
    setError("");
    try {
      await run();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      onDone();
    }
  };

  return (
    <section className="mem-changes" aria-labelledby="mem-changes-title">
      <h2 id="mem-changes-title">Pending changes</h2>
      <p className="muted">
        A Claude session proposed these. A note changes only when you confirm
        it.
      </p>
      {error !== "" && (
        <p className="mem-error" role="alert">
          {error}
        </p>
      )}
      <ul>
        {changes.map((c) => (
          <li key={c.id} className="mem-change">
            <p className="mem-change-head">
              <strong translate="no">{c.agent}</strong>
              {" · "}
              <span translate="no">
                {c.scope === "project" ? `${c.projectKey} / ` : "role / "}
                {c.topic}
              </span>
              {" · "}
              <span className="muted" translate="no">
                {c.proposedBy}
              </span>
            </p>
            <p className="mem-change-old">
              <span className="muted">Now: </span>
              {c.oldText}
            </p>
            <p className="mem-change-new">
              {c.newText === null ? (
                <strong>Delete this note</strong>
              ) : (
                <>
                  <span className="muted">Change to: </span>
                  {c.newText}
                </>
              )}
            </p>
            <div className="mem-change-actions">
              <button
                type="button"
                className="btn primary sm"
                disabled={busy !== null}
                onClick={() => act(c.id, () => api.confirmMemoryChange(c.id))}
              >
                Confirm
              </button>
              <button
                type="button"
                className="btn ghost sm"
                disabled={busy !== null}
                onClick={() => act(c.id, () => api.rejectMemoryChange(c.id))}
              >
                Reject
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
