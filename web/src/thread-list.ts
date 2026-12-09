import type { UiState } from "./model.ts";
import { participants, plainTitle } from "./thread.ts";
import type { ThreadSummary } from "./wire.ts";

// What the Threads list pane shows and how it filters, searches, sorts and groups (ADR 0111).

export type ListFilter = "all" | "running" | "needs" | "failed";
export type ListSort = "latest" | "cost" | "started";

/** One thread with the facts the list needs, from the summary plus live events. */
export type ListEntry = {
  thread: ThreadSummary;
  running: boolean;
  needsYou: number;
  failed: boolean;
  /** Agents that took part, for search. */
  agents: string[];
  taskIds: string[];
  startedAt: string;
};

const CANCELLED = "cancelled by the human";

export function listEntries(
  state: UiState,
  threads: ThreadSummary[],
): ListEntry[] {
  return threads.map((thread) => {
    const id = thread.id;
    const running =
      thread.active > 0 ||
      thread.activeAgents.length > 0 ||
      Object.values(state.thinking).some((m) => m.thread === id);
    const live =
      state.questions.filter((q) => q.thread === id).length +
      state.approvals.filter((a) => a.thread === id).length;
    const rows = state.rows.flatMap((r) =>
      r.type === "message" && r.message.thread === id ? [r] : [],
    );
    const last = rows.at(-1)?.message;
    const lastFailed =
      last?.status === "failed" && last.lastError !== CANCELLED;
    return {
      thread,
      running,
      needsYou: Math.max(thread.needsYou, live),
      failed: !running && (thread.failed || lastFailed),
      agents: [
        ...new Set([
          ...participants(state, id),
          ...thread.activeAgents,
          ...(thread.lastAgent ? [thread.lastAgent] : []),
        ]),
      ],
      taskIds: state.tasks.filter((t) => t.thread === id).map((t) => t.id),
      startedAt: rows[0]?.at ?? thread.lastAt,
    };
  });
}

/**
 * The one state word of a thread, a key of status.ts: the row's tone and
 * activity text and the header's status all read it, so they agree.
 */
export function entryState(
  e: Pick<ListEntry, "failed" | "needsYou" | "running">,
): "failed" | "waiting" | "running" | "done" {
  return e.failed
    ? "failed"
    : e.needsYou > 0
      ? "waiting"
      : e.running
        ? "running"
        : "done";
}

/** What waits for the human in a thread row: "Question", "2 approvals", "3 need you". */
export function needsWord(state: UiState, thread: string, count: number) {
  const q = state.questions.filter((x) => x.thread === thread).length;
  const a = state.approvals.filter((x) => x.thread === thread).length;
  if (a > 0 && q === 0) return a > 1 ? `${a} approvals` : "Approval";
  if (a > 0) return `${q + a} need you`;
  return count > 1 ? `${count} questions` : "Question";
}

export function filterCounts(entries: ListEntry[]): Record<ListFilter, number> {
  return {
    all: entries.length,
    running: entries.filter((e) => e.running).length,
    needs: entries.filter((e) => e.needsYou > 0).length,
    failed: entries.filter((e) => e.failed).length,
  };
}

export function filterEntries(
  entries: ListEntry[],
  filter: ListFilter,
): ListEntry[] {
  switch (filter) {
    case "running":
      return entries.filter((e) => e.running);
    case "needs":
      return entries.filter((e) => e.needsYou > 0);
    case "failed":
      return entries.filter((e) => e.failed);
    default:
      return entries;
  }
}

/** Case-insensitive match on title, thread id, agent ids and task ids. */
export function searchEntries(
  entries: ListEntry[],
  query: string,
): ListEntry[] {
  const q = query.trim().toLowerCase();
  if (q === "") return entries;
  return entries.filter((e) =>
    [plainTitle(e.thread.title), e.thread.id, ...e.agents, ...e.taskIds].some(
      (s) => s.toLowerCase().includes(q),
    ),
  );
}

const byLast = (a: ListEntry, b: ListEntry) =>
  a.thread.lastAt < b.thread.lastAt
    ? 1
    : a.thread.lastAt > b.thread.lastAt
      ? -1
      : 0;

export function sortEntries(entries: ListEntry[], sort: ListSort): ListEntry[] {
  const out = [...entries];
  if (sort === "cost") {
    return out.sort(
      (a, b) =>
        (b.thread.costUsd ?? 0) - (a.thread.costUsd ?? 0) || byLast(a, b),
    );
  }
  if (sort === "started") {
    return out.sort((a, b) =>
      a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0,
    );
  }
  return out.sort(byLast);
}

export type ListGroup = {
  key: "needs" | "running" | "earlier";
  label: "Needs you" | "Running" | "Earlier";
  entries: ListEntry[];
};

/** Needs you first, then Running, then Earlier; empty groups are left out. */
export function groupEntries(entries: ListEntry[]): ListGroup[] {
  const groups: ListGroup[] = [
    {
      key: "needs",
      label: "Needs you",
      entries: entries.filter((e) => e.needsYou > 0),
    },
    {
      key: "running",
      label: "Running",
      entries: entries.filter((e) => e.needsYou === 0 && e.running),
    },
    {
      key: "earlier",
      label: "Earlier",
      entries: entries.filter((e) => e.needsYou === 0 && !e.running),
    },
  ];
  return groups.filter((g) => g.entries.length > 0);
}
