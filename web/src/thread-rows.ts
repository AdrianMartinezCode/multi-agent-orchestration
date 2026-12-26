import { withRows } from "./live-events.ts";
import type { Row, UiState } from "./model.ts";
import { rowThread } from "./selectors.ts";

// Keeps a thread whole: the page loads only the newest rows of all threads
// together, so an open thread's own rows are read by thread and merged in.

/** What names a stored row; a live-only failure row has no stored twin. */
function identity(row: Row): string | undefined {
  if (row.type === "message") return `m:${row.message.id}`;
  if (row.type === "turn") return `t:${row.turn.messageId}`;
  if (row.type !== "audit") return undefined;
  const { messageId, agent, action, args, decision } = row.entry;
  return JSON.stringify(["a", messageId, agent, action, args, decision]);
}

/** `rows`, plus those of `others` it does not already hold. */
function missing(rows: Row[], others: Row[]): Row[] {
  // Counted, not just seen: an agent may make the same call twice.
  const held = new Map<string, number>();
  for (const row of rows) {
    const key = identity(row);
    if (key !== undefined) held.set(key, (held.get(key) ?? 0) + 1);
  }
  // Paired from the newest end: a cut log holds only the newest of equal calls.
  return others
    .toReversed()
    .filter((row) => {
      const key = identity(row);
      const left = key === undefined ? 0 : (held.get(key) ?? 0);
      if (key === undefined || left === 0) return true;
      held.set(key, left - 1);
      return false;
    })
    .reverse();
}

/** `rows` and what `others` adds to them, oldest first. */
export function union(rows: Row[], others: Row[]): Row[] {
  // A stable sort: rows of one instant keep the order the store gave them.
  return [...rows, ...missing(rows, others)].sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1 : 0,
  );
}

/**
 * The state with `stored` (one thread's rows as the store has them) in place of
 * their twins. Rows that arrived live and are not in `stored` yet stay.
 */
export function mergeThread(
  state: UiState,
  thread: string,
  stored: Row[],
): UiState {
  const known = withRows({ ...state, rows: [] }, stored);
  const all = { ...known, threadOf: { ...state.threadOf, ...known.threadOf } };
  const mine = stored.filter((r) => rowThread(all, r) === thread);
  return { ...all, rows: union(mine, state.rows) };
}
