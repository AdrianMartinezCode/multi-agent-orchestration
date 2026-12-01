import { clock } from "../rows.ts";
import type { ThreadSummary } from "../wire.ts";

type Props = {
  threads: ThreadSummary[];
  selected: string | null;
  onSelect: (thread: string | null) => void;
};

/** Threads from `GET /api/threads`, most recently active first. */
export function ThreadList({ threads, selected, onSelect }: Props) {
  const cls = (on: boolean) => `thread${on ? " selected" : ""}`;
  return (
    <section>
      <h2>Threads</h2>
      <button
        type="button"
        className={cls(selected === null)}
        onClick={() => onSelect(null)}
      >
        + new thread
      </button>
      {threads.map((t) => (
        <button
          key={t.id}
          type="button"
          className={cls(t.id === selected)}
          onClick={() => onSelect(t.id)}
        >
          <span className="id">
            {t.id} · {t.root} · {clock(t.lastAt)}
          </span>
          <span className="snippet">{t.title}</span>
        </button>
      ))}
    </section>
  );
}
