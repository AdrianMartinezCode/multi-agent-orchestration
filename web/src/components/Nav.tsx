import { clock } from "../format.ts";
import { formatRoute, type View } from "../route.ts";
import { Icon } from "./ui.tsx";

export type { View };

/** The sections, in the order the nav shows them; each shows in the step that builds its view. */
export const SECTIONS: { id: View; label: string }[] = [
  { id: "threads", label: "Threads" },
  { id: "tasks", label: "Tasks" },
  { id: "workflows", label: "Workflows" },
  { id: "agents", label: "Agents" },
  { id: "plugins", label: "Plugins" },
  { id: "memory", label: "Memory" },
  { id: "gate", label: "Gate" },
  { id: "metrics", label: "Metrics" },
  { id: "evals", label: "Evals" },
  { id: "database", label: "Database" },
];

const ICONS = {
  threads: Icon.Threads,
  tasks: Icon.Tasks,
  workflows: Icon.Workflows,
  agents: Icon.Agents,
  plugins: Icon.Plugin,
  memory: Icon.Memory,
  gate: Icon.Gate,
  metrics: Icon.Metrics,
  evals: Icon.Evals,
  // A team's drawer opens over Agents; it has no link of its own.
  teams: Icon.Agents,
  database: Icon.Database,
} as const;

const CONNECTION = {
  connecting: "Connecting…",
  live: "Live",
  down: "Reconnecting…",
};

/** Each count is unset until its data has loaded: no number beats a false 0. */
export type Counts = {
  threads?: number;
  tasksOpen?: number;
  agentsBusy?: number;
  workflows?: number;
  /** Registered plugins, and how many are broken, have errors or have code off. */
  plugins?: { total: number; toFix: number };
  /** Every note an agent or the human's Claude Code has saved (ADR 0152). */
  memoryNotes?: number;
  /** Open asks: approvals that wait for the human. */
  gateAsks?: number;
  /** Cases waiting for the human's label (E3); nothing is shown at 0. */
  toLabel?: number;
};

/** The words of the needs-you pill: always a sentence, never a bare number. Null: not loaded yet. */
export const needsLabel = (n: number | null): string =>
  n === null
    ? "Loading…"
    : n === 0
      ? "Nothing waiting"
      : n === 1
        ? "1 needs you"
        : `${n} need you`;

type Props = {
  view: View;
  onView: (v: View) => void;
  counts: Counts;
  /** Questions, approvals and tasks that wait for the human; null before the first load. */
  waiting: number | null;
  onNeedsYou: () => void;
  conn: keyof typeof CONNECTION;
  /** When the page last heard from the server (ms), if it has. */
  updatedAt: number | null;
  className?: string;
  /** Called after a section is picked (the phone drawer closes). */
  onPick?: () => void;
};

/** The small text next to a section: what is open, busy or there. */
function countText(id: View, c: Counts): string | null {
  if (id === "threads")
    return c.threads === undefined ? null : String(c.threads);
  if (id === "tasks")
    return c.tasksOpen === undefined ? null : `${c.tasksOpen} open`;
  if (id === "workflows")
    return c.workflows === undefined ? null : String(c.workflows);
  if (id === "agents")
    return c.agentsBusy === undefined ? null : `${c.agentsBusy} busy`;
  if (id === "plugins") {
    if (c.plugins === undefined) return null;
    return c.plugins.toFix > 0
      ? `${c.plugins.toFix} to fix`
      : String(c.plugins.total);
  }
  if (id === "memory")
    return c.memoryNotes === undefined
      ? null
      : `${c.memoryNotes} ${c.memoryNotes === 1 ? "note" : "notes"}`;
  if (id === "evals")
    return c.toLabel === undefined || c.toLabel === 0
      ? null
      : `${c.toLabel} to label`;
  if (id === "gate")
    return c.gateAsks === undefined
      ? null
      : `${c.gateAsks} ${c.gateAsks === 1 ? "ask" : "asks"}`;
  return null;
}

/** The link's name; Evals says its count there, where "Evals" alone hides it. */
function linkName(id: View, label: string, c: Counts): string {
  if (id !== "evals" || !c.toLabel) return label;
  return `${label}, ${c.toLabel} ${c.toLabel === 1 ? "item" : "items"} to label`;
}

/**
 * The sections (links, ADR 0112), what needs the human and the connection
 * (ADR 0060). 200 px wide; below 1100 px CSS folds it to 56 px of icons, so
 * every link keeps its name in `aria-label` and `title`.
 */
export function Nav({
  view,
  onView,
  counts,
  waiting,
  onNeedsYou,
  conn,
  updatedAt,
  className = "",
  onPick,
}: Props) {
  const status =
    conn === "live" && updatedAt !== null
      ? `Live · updated ${clock(updatedAt)}`
      : CONNECTION[conn];
  return (
    <nav className={`nav ${className}`.trim()} aria-label="Sections">
      <p className="nav-name">Orchestration</p>
      <ul className="nav-list">
        {SECTIONS.map((s) => {
          const Glyph = ICONS[s.id];
          const count = countText(s.id, counts);
          const countId = `nav-count-${s.id}`;
          const name = linkName(s.id, s.label, counts);
          return (
            <li key={s.id}>
              <a
                href={formatRoute({ view: s.id, id: null })}
                className={`nav-link${view === s.id ? " selected" : ""}`}
                aria-current={view === s.id ? "page" : undefined}
                aria-label={name}
                aria-describedby={
                  count && name === s.label ? countId : undefined
                }
                title={s.label}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
                    return;
                  e.preventDefault();
                  onView(s.id);
                  onPick?.();
                }}
              >
                <Glyph size={18} />
                <span className="nav-label">{s.label}</span>
                {count && (
                  <span
                    className={`nav-count${s.id === "plugins" && counts.plugins && counts.plugins.toFix > 0 ? " warn" : ""}`}
                    id={countId}
                  >
                    {count}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
      <div className="nav-foot">
        <button
          type="button"
          className={`needs-pill${waiting !== null && waiting > 0 ? " on" : ""}`}
          onClick={() => {
            onNeedsYou();
            onPick?.();
          }}
          title={needsLabel(waiting)}
        >
          <Icon.Bell size={16} />
          <span className="needs-text">{needsLabel(waiting)}</span>
          {waiting !== null && waiting > 0 && (
            <span className="needs-badge" aria-hidden="true">
              {waiting}
            </span>
          )}
        </button>
        <p className={`conn ${conn}`} role="status" title={status}>
          <span className="dot" aria-hidden="true" />
          <span className="conn-label">{status}</span>
        </p>
      </div>
    </nav>
  );
}
