import { formatRoute, type View } from "../route.ts";

export type { View };

const VIEWS: { id: View; label: string }[] = [
  { id: "threads", label: "Threads" },
  { id: "tasks", label: "Tasks" },
  { id: "agents", label: "Agents" },
  { id: "database", label: "Database" },
];

const CONNECTION = {
  connecting: "connecting…",
  live: "live",
  down: "reconnecting…",
};

type Props = {
  view: View;
  onView: (v: View) => void;
  /** Questions, approvals and tasks that wait for the human. */
  waiting: number;
  onNeedsYou: () => void;
  conn: keyof typeof CONNECTION;
};

/** The name, the views (links, ADR 0112), what needs the human, the connection (ADR 0060). */
export function TopBar({ view, onView, waiting, onNeedsYou, conn }: Props) {
  return (
    <header className="topbar">
      <h1>Orchestration</h1>
      <nav className="views" aria-label="Views">
        {VIEWS.map((v) => (
          <a
            key={v.id}
            href={formatRoute({ view: v.id, id: null })}
            className={`view-tab${view === v.id ? " selected" : ""}`}
            aria-current={view === v.id ? "page" : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
                return;
              e.preventDefault();
              onView(v.id);
            }}
          >
            {v.label}
          </a>
        ))}
      </nav>
      <button
        type="button"
        className={`btn needs-btn${waiting > 0 ? " on" : ""}`}
        onClick={onNeedsYou}
        title={`Needs you: ${waiting} waiting`}
      >
        <span className="needs-label">Needs you</span>
        <span className="count">{waiting}</span>
      </button>
      <span
        className={`conn ${conn}`}
        role="status"
        title={`Connection: ${CONNECTION[conn]}`}
      >
        <span className="dot" aria-hidden="true" />
        <span className="conn-label">{CONNECTION[conn]}</span>
      </span>
    </header>
  );
}
