import type { ReactNode } from "react";
import type { MemoryOverview } from "../memory-types.ts";
import {
  addressRoute,
  agentMatches,
  agentStats,
  findProject,
  type MemoryAddress,
  type MemorySort,
  matchWord,
  needle,
  noteCount,
  plural,
  projectId,
  projectMatches,
  projectTitle,
  sortAgents,
  sortProjects,
} from "../memory-view.ts";
import type { Route } from "../route.ts";
import { AgentItem, pick, RepoItem } from "./MemoryItems.tsx";
import { Icon } from "./ui.tsx";

export type ListProps = {
  /** `GET /api/memory`; null until it has loaded. */
  data: MemoryOverview | null;
  error: string;
  onRetry: () => void;
  /** Every agent the page knows (cards and notes). */
  agents: string[];
  address: MemoryAddress;
  sort: MemorySort;
  onSort: (s: MemorySort) => void;
  go: (r: Route) => void;
  /** Typing in the filter: replaces the address. */
  onQuery: (q: string) => void;
  /** Changes outside sessions proposed that wait for the human (ADR 0169). */
  pending?: number;
};

const SORTS: { id: MemorySort; label: string }[] = [
  { id: "recent", label: "Recently updated" },
  { id: "name", label: "Name" },
  { id: "notes", label: "Most notes" },
];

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

/** By project | By agent: links, because the mode is in the address. */
function ModeSwitch({ p }: { p: ListProps }) {
  const { mode, q } = p.address;
  return (
    <nav className="seg mem-mode" aria-label="Group memory">
      {(["project", "agent"] as const).map((m) => {
        const to = addressRoute({ mode: m, q });
        return (
          <a
            key={m}
            {...pick(p.go, to)}
            aria-current={mode === m ? "page" : undefined}
          >
            {m === "project" ? "By project" : "By agent"}
          </a>
        );
      })}
    </nav>
  );
}

function Controls({ p }: { p: ListProps }) {
  const { q, mode } = p.address;
  const clear = () => p.onQuery("");
  return (
    <div className="mem-head">
      <ModeSwitch p={p} />
      <input
        type="search"
        className="thread-search"
        aria-label="Filter notes"
        placeholder="Filter notes"
        value={q}
        onChange={(e) => p.onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && q !== "") {
            e.preventDefault();
            clear();
          }
        }}
      />
      {p.data && (
        <select
          className="thread-sort"
          aria-label={mode === "project" ? "Sort repos" : "Sort agents"}
          value={p.sort}
          onChange={(e) => p.onSort(e.target.value as MemorySort)}
        >
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** The repos (By project) or the agents (By agent), filtered and sorted. */
export function MemoryList(p: ListProps) {
  const { data, address } = p;
  const { mode, q } = address;
  const filtering = needle(q) !== "";
  const routeOf = (id: string) =>
    addressRoute(
      mode === "project" ? { mode, project: id, q } : { mode, agent: id, q },
    );
  const all = data?.projects ?? [];
  // An old address by a shared key selects the one repo it opens.
  const open = findProject(all, address.project);
  const selected =
    mode === "project" ? open && projectId(open, all) : address.agent;
  let total = "";
  let items: ReactNode = null;
  let none = false;
  if (data) {
    const empty = data.projects.length === 0 && noteCount(data) === 0;
    if (mode === "project") {
      const hits = new Map(data.projects.map((x) => [x, projectMatches(x, q)]));
      const shown = sortProjects(
        data.projects.filter((x) => !filtering || (hits.get(x) ?? 0) > 0),
        p.sort,
      );
      total = filtering
        ? `${matchWord([...shown].reduce((n, x) => n + (hits.get(x) ?? 0), 0))} in ${plural(shown.length, "repo")}`
        : `${plural(noteCount(data), "note")} · ${plural(data.projects.length, "repo")} · ${plural(p.agents.length, "agent")}`;
      none = empty || shown.length === 0;
      items = shown.map((x) => (
        <RepoItem
          key={projectId(x, all)}
          p={x}
          title={projectTitle(x, all)}
          to={routeOf(projectId(x, all))}
          go={p.go}
          selected={projectId(x, all) === selected}
          hits={filtering ? (hits.get(x) ?? 0) : null}
        />
      ));
    } else {
      const hits = new Map(
        p.agents.map((id) => [id, agentMatches(data, id, q)]),
      );
      const shown = sortAgents(
        p.agents.filter((id) => !filtering || (hits.get(id) ?? 0) > 0),
        data,
        p.sort,
      );
      total = filtering
        ? `${matchWord(shown.reduce((n, id) => n + (hits.get(id) ?? 0), 0))} in ${plural(shown.length, "agent")}`
        : `${plural(noteCount(data), "note")} · ${plural(data.projects.length, "repo")} · ${plural(p.agents.length, "agent")}`;
      none = empty || shown.length === 0;
      items = shown.map((id) => (
        <AgentItem
          key={id}
          id={id}
          stats={agentStats(data, id)}
          to={routeOf(id)}
          go={p.go}
          selected={id === selected}
          hits={filtering ? (hits.get(id) ?? 0) : null}
        />
      ));
    }
    if (empty) items = null;
  }
  return (
    <div className="mem-list">
      <Controls p={p} />
      <Notice p={p} />
      {data && none && (
        <div className="empty">
          {filtering ? (
            <>
              <p>{`No notes match "${q.trim()}".`}</p>
              <button
                type="button"
                className="btn secondary"
                onClick={() => p.onQuery("")}
              >
                Clear filter
              </button>
            </>
          ) : (
            <p>
              No notes yet. Agents save notes with remember while they work;
              your Claude Code notes for these repos show here too.
            </p>
          )}
        </div>
      )}
      {data && !none && (
        <>
          <p className="mem-total">
            {total}
            {p.pending ? ` · ${plural(p.pending, "change")} waiting` : ""}
          </p>
          <ul className="mem-items">{items}</ul>
        </>
      )}
    </div>
  );
}
