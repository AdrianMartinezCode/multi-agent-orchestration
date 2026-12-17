import type { ReactNode } from "react";
import type { MemoryOverview, MemoryProject } from "../memory-types.ts";
import {
  isFork,
  type MemorySort,
  noteCount,
  plural,
  projectStats,
  projectTitle,
  shortDay,
  sortProjects,
} from "../memory-view.ts";
import { formatRoute, type Route } from "../route.ts";
import { Icon } from "./ui.tsx";

export type ListProps = {
  /** `GET /api/memory`; null until it has loaded. */
  data: MemoryOverview | null;
  error: string;
  onRetry: () => void;
  /** How many agents there are, for the total line. */
  agentCount: number;
  sort: MemorySort;
  onSort: (s: MemorySort) => void;
};

const SORTS: { id: MemorySort; label: string }[] = [
  { id: "recent", label: "Recently updated" },
  { id: "name", label: "Name" },
  { id: "notes", label: "Most notes" },
];

/** A link to an address: a plain click stays on the page, the rest is the browser's. */
export function pick(go: (r: Route) => void, to: Route) {
  return {
    href: formatRoute(to),
    onClick: (e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      go(to);
    },
  };
}

function Item({
  to,
  go,
  selected,
  children,
}: {
  to: Route;
  go: (r: Route) => void;
  selected: boolean;
  children: ReactNode;
}) {
  return (
    <li>
      <a
        {...pick(go, to)}
        className={`mem-item${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
      >
        {children}
      </a>
    </li>
  );
}

function RepoItem({
  p,
  selected,
  to,
  go,
}: {
  p: MemoryProject;
  selected: boolean;
  to: Route;
  go: (r: Route) => void;
}) {
  const s = projectStats(p);
  return (
    <Item to={to} go={go} selected={selected}>
      <span className="mi-top">
        <span className="mi-title" title={p.key}>
          {projectTitle(p)}
        </span>
        {isFork(p.key) && <span className="chip fork">fork</span>}
        {s.latest && (
          <time className="mi-date" dateTime={s.latest}>
            {shortDay(s.latest)}
          </time>
        )}
      </span>
      {p.path && (
        <span className="mi-path mono" title={p.path}>
          {p.path}
        </span>
      )}
      <span className="mi-meta">
        {`${plural(s.agents, "agent")} · ${plural(s.notes, "note")} · `}
        {s.claudeNotes > 0
          ? `Claude Code ${s.claudeNotes}`
          : "no Claude Code notes"}
      </span>
    </Item>
  );
}

function Controls({
  label,
  sort,
  onSort,
}: Pick<ListProps, "sort" | "onSort"> & { label: string }) {
  return (
    <select
      className="thread-sort"
      aria-label={label}
      value={sort}
      onChange={(e) => onSort(e.target.value as MemorySort)}
    >
      {SORTS.map((s) => (
        <option key={s.id} value={s.id}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

function Notice({ p }: { p: ListProps }) {
  if (p.data === null && p.error === "") {
    return (
      <div className="mem-loading" aria-busy="true">
        <p role="status">Loading memory…</p>
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton" />
        ))}
      </div>
    );
  }
  if (p.error === "") return null;
  return (
    <div className="mem-error" role="alert">
      <Icon.Alert size={16} aria-hidden="true" />
      <p>Couldn't load memory.</p>
      <button type="button" className="btn secondary" onClick={p.onRetry}>
        Try again
      </button>
    </div>
  );
}

/** The repos, with their counts and latest dates (By project). */
export function MemoryList({
  p,
  selected,
  routeOf,
  go,
}: {
  p: ListProps;
  selected: string | null;
  routeOf: (key: string) => Route;
  go: (r: Route) => void;
}) {
  const { data } = p;
  const empty =
    data !== null && data.projects.length === 0 && noteCount(data) === 0;
  return (
    <nav className="mem-list" aria-label="Memory">
      <Notice p={p} />
      {empty && (
        <p className="empty">
          No notes yet. Agents save notes with remember while they work; your
          Claude Code notes for these repos show here too.
        </p>
      )}
      {data && !empty && (
        <>
          <div className="mem-head">
            <p className="mem-total">
              {`${plural(noteCount(data), "note")} · ${plural(data.projects.length, "repo")} · ${plural(p.agentCount, "agent")}`}
            </p>
            <Controls label="Sort repos" sort={p.sort} onSort={p.onSort} />
          </div>
          <ul className="mem-items">
            {sortProjects(data.projects, p.sort).map((pr) => (
              <RepoItem
                key={pr.key}
                p={pr}
                selected={pr.key === selected}
                to={routeOf(pr.key)}
                go={go}
              />
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}
