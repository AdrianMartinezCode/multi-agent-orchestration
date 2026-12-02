import type { Pair } from "./chat.ts";
import type { SubagentUse, Subconversation, ThreadGraph } from "./wire.ts";

// The subconversation graph as a vertical outline (ADR 0060): one row per
// agent reached, under the row it was reached from, so it never overflows
// sideways however deep or wide the thread grows.

/** An agent reached in the thread: the subconversation between it and `from`. */
export type AgentRow = {
  kind: "agent";
  key: string;
  agent: string;
  /** Who opened the subconversation (the human, a source, or an agent). */
  from: string;
  pair: Pair;
  /** Messages in the subconversation, both ways; unknown for an outside sender. */
  count?: number;
  depth: number;
};

/** A Claude subagent an agent used (ADR 0048), under that agent's first row. */
export type SubagentRow = {
  kind: "subagent";
  key: string;
  depth: number;
} & SubagentUse;

export type OutlineRow = AgentRow | SubagentRow;

type Node = { row: AgentRow; children: Node[]; subs: SubagentUse[] };

/**
 * Rows in reading order (depth first). A subconversation sits under the row
 * of the conversation its first message was caused by (`parent`); one whose
 * parent is an outside sender sits under that sender's row to its opener.
 * Anything that cannot be placed goes at the top level, so nothing is lost.
 */
export function flowOutline(graph: ThreadGraph): OutlineRow[] {
  const top: Node[] = [];
  /** Outside sender → its rows, by agent. */
  const outside = new Map<string, Map<string, Node>>();
  for (const e of graph.edges) {
    if (e.subconversation !== null) continue;
    const node: Node = {
      row: {
        kind: "agent",
        key: `${e.from}>${e.to}`,
        agent: e.to,
        from: e.from,
        pair: { a: e.from, b: e.to },
        depth: 0,
      },
      children: [],
      subs: [],
    };
    const byAgent = outside.get(e.from) ?? new Map<string, Node>();
    if (byAgent.has(e.to)) continue;
    byAgent.set(e.to, node);
    outside.set(e.from, byAgent);
    top.push(node);
  }

  const bySub = new Map<string, Node>();
  const subNode = (s: Subconversation): Node => {
    const agent = s.a === s.opener ? s.b : s.a;
    return {
      row: {
        kind: "agent",
        key: s.id,
        agent,
        from: s.opener,
        pair: { a: s.opener, b: agent },
        count: s.count,
        depth: 0,
      },
      children: [],
      subs: [],
    };
  };
  const ids = new Set(graph.subconversations.map((s) => s.id));
  let pending = [...graph.subconversations];
  // Parents usually come first; repeat while a pass still places something.
  for (let placed = true; placed && pending.length > 0; ) {
    placed = false;
    const waiting: Subconversation[] = [];
    for (const s of pending) {
      const parent =
        bySub.get(s.parent) ?? outside.get(s.parent)?.get(s.opener);
      // A parent subconversation not placed yet: try again on the next pass.
      if (!parent && ids.has(s.parent) && !bySub.has(s.parent)) {
        waiting.push(s);
        continue;
      }
      const node = subNode(s);
      (parent ? parent.children : top).push(node);
      bySub.set(s.id, node);
      placed = true;
    }
    pending = waiting;
  }
  // A cycle of parents (should not happen): the rest go at the top level.
  for (const s of pending) top.push(subNode(s));

  const rows: OutlineRow[] = [];
  const firstNode = new Map<string, Node>();
  const index = (nodes: Node[]) => {
    for (const n of nodes) {
      if (!firstNode.has(n.row.agent)) firstNode.set(n.row.agent, n);
      index(n.children);
    }
  };
  index(top);
  const orphans: SubagentUse[] = [];
  for (const s of graph.subagents) {
    const n = firstNode.get(s.agent);
    if (n) n.subs.push(s);
    else orphans.push(s);
  }
  const walk = (nodes: Node[], depth: number) => {
    for (const n of nodes) {
      rows.push({ ...n.row, depth });
      for (const s of n.subs) {
        rows.push({
          kind: "subagent",
          key: `${s.agent}/${s.type}`,
          depth: depth + 1,
          ...s,
        });
      }
      walk(n.children, depth + 1);
    }
  };
  walk(top, 0);
  for (const s of orphans) {
    rows.push({
      kind: "subagent",
      key: `${s.agent}/${s.type}`,
      depth: 0,
      ...s,
    });
  }
  return rows;
}
