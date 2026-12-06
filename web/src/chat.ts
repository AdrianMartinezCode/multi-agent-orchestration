import { type Row, rowThread, type UiState } from "./model.ts";

/** The human, an outside source (`source:<name>`) or an outside caller (`external:<name>`, ADR 0066): not an agent. */
export const isOutside = (id: string) =>
  id === "human" || id.startsWith("source:") || id.startsWith("external:");

/** Two participants of a conversation; `a` may be the human or a source. */
export type Pair = { a: string; b: string };

export const samePair = (p: Pair | null, q: Pair) =>
  p !== null && ((p.a === q.a && p.b === q.b) || (p.a === q.b && p.b === q.a));

/** What the main chat shows for one row. */
export type ChatItem = { key: number } & (
  | { kind: "row"; row: Row }
  /** A message between agents, shown as a link to its subconversation. */
  | { kind: "link"; row: Row & { type: "message" }; pair: Pair }
);

/**
 * The main chat of the selected thread (ADR 0044): what the human and outside
 * sources wrote, and what the agents they wrote to did and said. Messages
 * between agents show as links to their subconversation when one side is
 * such an agent; the rest live only in the side panel.
 */
export function mainChat(state: UiState): ChatItem[] {
  if (state.selected === null) return [];
  // Rows only ever get appended (or all replaced on reload), so the index is a stable key.
  const rows = state.rows
    .map((row, key) => ({ row, key }))
    .filter(({ row }) => rowThread(state, row) === state.selected);
  const front = new Set<string>();
  for (const { row } of rows) {
    if (row.type === "message" && isOutside(row.message.from)) {
      front.add(row.message.to);
    }
  }
  return rows.flatMap(({ row, key }): ChatItem[] => {
    if (row.type === "message") {
      const { from, to } = row.message;
      if (isOutside(from)) return [{ key, kind: "row", row }];
      return front.has(from) || front.has(to)
        ? [{ key, kind: "link", row, pair: { a: from, b: to } }]
        : [];
    }
    const agent =
      row.type === "audit"
        ? row.entry.agent
        : row.type === "turn"
          ? row.turn.agent
          : row.agent;
    return front.has(agent) ? [{ key, kind: "row", row }] : [];
  });
}
