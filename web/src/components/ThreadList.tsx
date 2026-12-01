import { threads, type UiState } from "../model.ts";
import { clock } from "../rows.ts";

type Props = { state: UiState; onSelect: (thread: string | null) => void };

export function ThreadList({ state, onSelect }: Props) {
  const cls = (selected: boolean) => `thread${selected ? " selected" : ""}`;
  return (
    <section>
      <h2>Threads</h2>
      <button
        type="button"
        className={cls(state.selected === null)}
        onClick={() => onSelect(null)}
      >
        + new thread
      </button>
      {threads(state).map((t) => (
        <button
          key={t.id}
          type="button"
          className={cls(t.id === state.selected)}
          onClick={() => onSelect(t.id)}
        >
          <span className="id">
            {t.id} · {clock(t.last)}
          </span>
          <span className="snippet">{t.first}</span>
        </button>
      ))}
    </section>
  );
}
