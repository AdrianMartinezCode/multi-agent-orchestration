import type { UiState } from "../model.ts";
import { statusOf } from "../status.ts";
import { ago, plainTitle, threadMarks } from "../thread.ts";
import type { ThreadSummary } from "../wire.ts";

type Props = {
  state: UiState;
  threads: ThreadSummary[];
  selected: string | null;
  onSelect: (thread: string | null) => void;
};

/** Threads from `GET /api/threads`, most recently active first, with what each waits for. */
export function ThreadList({ state, threads, selected, onSelect }: Props) {
  return (
    <nav className="rail-section threads" aria-label="Threads">
      <button
        type="button"
        className={`btn ${selected === null ? "primary" : "secondary"} new-thread`}
        aria-current={selected === null ? "page" : undefined}
        onClick={() => onSelect(null)}
      >
        New thread
      </button>
      <h2>Threads</h2>
      {threads.length === 0 && (
        <p className="empty">No threads yet. Write a message to start one.</p>
      )}
      <ul>
        {threads.map((t) => {
          const marks = threadMarks(state, t);
          return (
            <li key={t.id}>
              <button
                type="button"
                className={`thread-item${t.id === selected ? " selected" : ""}`}
                aria-current={t.id === selected ? "page" : undefined}
                onClick={() => onSelect(t.id)}
              >
                <span className="title" title={plainTitle(t.title)}>
                  {plainTitle(t.title)}
                </span>
                <span className="meta">
                  <span className="mono">
                    {t.id}
                    {t.root !== "human" &&
                      ` · from ${t.root.replace(/^source:/, "")}`}
                  </span>
                  <span>{ago(t.lastAt)}</span>
                </span>
                <span className="marks">
                  {marks.running && (
                    <span
                      className={`mark running tone-${statusOf("running").tone}`}
                    >
                      {statusOf("running").label}
                    </span>
                  )}
                  {marks.retrying && (
                    <span
                      className={`mark retrying tone-${statusOf("retrying").tone}`}
                    >
                      {statusOf("retrying").label}
                    </span>
                  )}
                  {marks.needsYou > 0 && (
                    <span
                      className={`mark waiting tone-${statusOf("waiting").tone}`}
                    >
                      {statusOf("waiting").label}
                      {marks.needsYou > 1 ? ` · ${marks.needsYou}` : ""}
                    </span>
                  )}
                  {marks.failed && (
                    <span
                      className={`mark ${marks.failed === "cancelled" ? "neutral" : "error"} tone-${statusOf(marks.failed).tone}`}
                    >
                      {statusOf(marks.failed).label}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
