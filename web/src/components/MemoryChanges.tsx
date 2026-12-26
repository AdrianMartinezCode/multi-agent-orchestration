import { useState } from "react";
import { api } from "../api.ts";
import type { MemoryChange } from "../memory-types.ts";

type Props = {
  /** The pending changes of `GET /api/memory/changes`. */
  changes: MemoryChange[];
  /** Loads the list and the notes again after Confirm or Reject. */
  onDone: () => void;
};

/** A Confirm or Reject the server refused: the change and what it said. */
type Refused = { change: MemoryChange; why: string };

/**
 * Edits and deletes outside sessions proposed to agents' notes (ADR 0169). A
 * change does nothing until the human clicks Confirm on that one change.
 */
export function MemoryChanges({ changes, onDone }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [refused, setRefused] = useState<Record<string, Refused>>({});
  // A stale change leaves the pending list; its card stays until dismissed,
  // or it would look applied.
  const gone = Object.values(refused)
    .map((r) => r.change)
    .filter((c) => !changes.some((p) => p.id === c.id));
  if (changes.length === 0 && gone.length === 0) return null;

  const forget = (id: string) => setRefused(({ [id]: _, ...rest }) => rest);

  const act = async (
    change: MemoryChange,
    verb: "applied" | "rejected",
    run: () => Promise<unknown>,
  ) => {
    setBusy(change.id);
    forget(change.id);
    try {
      await run();
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      setRefused((all) => ({
        ...all,
        [change.id]: { change, why: `Not ${verb}: ${reason}` },
      }));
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
      <ul>
        {[...changes, ...gone].map((c) => (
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
            {refused[c.id] && (
              <p className="mem-error" role="alert">
                {refused[c.id]?.why}
              </p>
            )}
            <div className="mem-change-actions">
              {gone.includes(c) ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => forget(c.id)}
                >
                  Dismiss
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn primary sm"
                    disabled={busy !== null}
                    onClick={() =>
                      act(c, "applied", () => api.confirmMemoryChange(c.id))
                    }
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={busy !== null}
                    onClick={() =>
                      act(c, "rejected", () => api.rejectMemoryChange(c.id))
                    }
                  >
                    Reject
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
