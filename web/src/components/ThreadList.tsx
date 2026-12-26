import { useMemo, useState } from "react";
import { elapsed, money } from "../format.ts";
import { LOG_LIMIT, type UiState } from "../model.ts";
import { pluginOfAgent } from "../plugins.ts";
import { statusOf } from "../status.ts";
import { plainTitle, threadMarks } from "../thread.ts";
import {
  entryState,
  filterCounts,
  filterEntries,
  groupEntries,
  type ListEntry,
  type ListFilter,
  type ListSort,
  listEntries,
  needsWord,
  searchEntries,
  sortEntries,
} from "../thread-list.ts";
import type { ThreadSummary } from "../wire.ts";
import { OriginChip } from "./OriginChip.tsx";
import { Avatar } from "./ui.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

type Props = {
  state: UiState;
  threads: ThreadSummary[];
  selected: string | null;
  onSelect: (thread: string | null) => void;
  /** The clock for ages, for tests. */
  now?: number;
};

const FILTERS: { id: ListFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "needs", label: "Needs you" },
  { id: "failed", label: "Failed" },
];
const SORTS: { id: ListSort; label: string }[] = [
  { id: "latest", label: "Latest activity" },
  { id: "cost", label: "Cost" },
  { id: "started", label: "Started" },
];

/** Who works on the thread now and for how long, or who answered last and when. */
function activity(
  state: UiState,
  e: ListEntry,
  now: number,
): { agent?: string; rest: string } {
  const t = e.thread;
  // The word is the status map's word for the thread's state, the same one the
  // header and the People tab read.
  const word = statusOf(entryState(e)).label;
  if (e.running && e.needsYou === 0) {
    const mine = Object.values(state.thinking)
      .filter((m) => m.thread === t.id)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const agent = mine[0]?.to ?? t.activeAgents[0] ?? t.lastAgent;
    const since = mine[0]?.createdAt ?? t.lastAt;
    return agent
      ? { agent, rest: ` ${word} · ${elapsed(since, now)}` }
      : { rest: `working · ${elapsed(since, now)}` };
  }
  if (!t.lastAgent) return { rest: e.needsYou > 0 ? word : "no reply yet" };
  return {
    agent: t.lastAgent,
    rest: ` · ${word} · ${elapsed(t.lastAt, now)}`,
  };
}

function Row({
  state,
  entry: e,
  selected,
  now,
  onSelect,
}: {
  state: UiState;
  entry: ListEntry;
  selected: boolean;
  now: number;
  onSelect: (thread: string) => void;
}) {
  const t = e.thread;
  const title = plainTitle(t.title);
  const retrying = threadMarks(state, t).retrying;
  // The dot's tone is the status word's tone (status.ts), the same as everywhere.
  const key = entryState(e);
  const tone = statusOf(key === "done" ? "idle" : key).tone;
  const agent = e.running
    ? (Object.values(state.thinking).find((m) => m.thread === t.id)?.to ??
      t.activeAgents[0])
    : undefined;
  const who = agent ?? t.lastAgent;
  const last = activity(state, e, now);
  const lastPlugin = last.agent
    ? pluginOfAgent(last.agent, state.agents)
    : undefined;
  return (
    <li>
      <button
        type="button"
        className={`thread-item${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
        onClick={() => onSelect(t.id)}
      >
        <span className="row-top">
          <span
            className={`dot tone-${tone}${e.running ? " run" : ""}`}
            aria-hidden="true"
          />
          <span className="title" title={title}>
            {title}
          </span>
          <span className="cost">
            {t.costUsd === undefined ? "—" : money(t.costUsd)}
          </span>
        </span>
        <span className="row-sub">
          {e.needsYou > 0 && (
            <span className={`mark waiting tone-${statusOf("waiting").tone}`}>
              {needsWord(state, t.id, e.needsYou)}
            </span>
          )}
          {e.failed && (
            <span className={`mark error tone-${statusOf("failed").tone}`}>
              Failed
            </span>
          )}
          {t.root !== "human" && (
            <span className="mark neutral tone-neutral">
              {`from ${t.root.replace(/^(source|schedule):/, "")}`}
            </span>
          )}
          {t.workflow && <WorkflowChip workflow={t.workflow} step={t.step} />}
          {retrying && (
            <span className={`mark retrying tone-${statusOf("retrying").tone}`}>
              {statusOf("retrying").label}
            </span>
          )}
          {who && <Avatar id={who} />}
          <span className="who">
            {last.agent}
            {lastPlugin && (
              <>
                {" "}
                <OriginChip plugin={lastPlugin} />
              </>
            )}
            {last.rest}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * Threads from `GET /api/threads` in their own scrolling pane: search, filter,
 * sort, and rows grouped by what needs the human (ADR 0111).
 */
export function ThreadList({
  state,
  threads,
  selected,
  onSelect,
  now = Date.now(),
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [sort, setSort] = useState<ListSort>("latest");
  const entries = useMemo(() => listEntries(state, threads), [state, threads]);
  const counts = filterCounts(entries);
  const shown = sortEntries(
    searchEntries(filterEntries(entries, filter), query),
    sort,
  );
  const word = FILTERS.find((f) => f.id === filter)?.label.toLowerCase();
  return (
    <nav className="thread-list" aria-label="Threads">
      <div className="thread-list-head">
        <button
          type="button"
          className={`btn ${selected === null ? "primary" : "secondary"} new-thread`}
          aria-current={selected === null ? "page" : undefined}
          onClick={() => onSelect(null)}
        >
          New thread
        </button>
        <input
          type="search"
          className="thread-search"
          aria-label="Search threads"
          placeholder="Search threads, agents, task ids"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <fieldset className="seg" aria-label="Filter threads">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span className="n">{counts[f.id]}</span>
            </button>
          ))}
        </fieldset>
        <select
          className="thread-sort"
          aria-label="Sort threads"
          value={sort}
          onChange={(e) => setSort(e.target.value as ListSort)}
        >
          {SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <div className="thread-scroll">
        {threads.length === 0 ? (
          <p className="empty">
            No threads yet. Send a message to an agent to start one.
          </p>
        ) : shown.length === 0 ? (
          <div className="empty">
            {query.trim() !== "" ? (
              <>
                <p>No threads match “{query.trim()}”.</p>
                {state.cut && (
                  <p>
                    Agent names are searched only in the newest{" "}
                    {LOG_LIMIT.toLocaleString("en-US")} log rows and in the open
                    thread.
                  </p>
                )}
              </>
            ) : (
              <>
                <p>No {word} threads in the last 30 days.</p>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => setFilter("all")}
                >
                  Show all threads
                </button>
              </>
            )}
          </div>
        ) : (
          groupEntries(shown).map((g) => (
            <div key={g.key}>
              <h3 className="group-label">{g.label}</h3>
              <ul>
                {g.entries.map((e) => (
                  <Row
                    key={e.thread.id}
                    state={state}
                    entry={e}
                    selected={e.thread.id === selected}
                    now={now}
                    onSelect={onSelect}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </nav>
  );
}
