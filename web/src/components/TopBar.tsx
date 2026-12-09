export type View = "threads" | "tasks" | "agents" | "database";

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
  /** Pending questions and approvals. */
  waiting: number;
  onNeedsYou: () => void;
  conn: keyof typeof CONNECTION;
};

/** The name, the views, what needs the human, the connection (ADR 0060). */
export function TopBar({ view, onView, waiting, onNeedsYou, conn }: Props) {
  return (
    <header className="topbar">
      <h1>Orchestration</h1>
      <nav className="views" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            className={`view-tab${view === v.id ? " selected" : ""}`}
            aria-current={view === v.id ? "page" : undefined}
            onClick={() => onView(v.id)}
          >
            {v.label}
          </button>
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
