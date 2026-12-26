import type { Envelope } from "../../domain/types.ts";
import type { SubagentUse } from "./subagents.ts";

// The subconversation graph of one thread (ADR 0040, 0043), derived on read.

export type GraphNode = {
  id: string;
  kind: "human" | "source" | "agent";
};

/** The messages between two agents in a thread, both directions. */
export type Subconversation = {
  /** `a~b`, the two agents sorted. */
  id: string;
  a: string;
  b: string;
  /** The agent that sent the first message between them. */
  opener: string;
  /**
   * Where the opening message came from: the id of the subconversation that
   * holds its cause, or the outside sender (`human`, `source:<name>`,
   * `schedule:<name>`) whose message the opener was working on.
   */
  parent: string;
  count: number;
  first: string;
  last: string;
};

/** An edge from the agent that opened a conversation to the one it asked. */
export type GraphEdge = {
  from: string;
  to: string;
  /** The subconversation, or null for a message from an outside sender. */
  subconversation: string | null;
};

export type ThreadGraph = {
  thread: string;
  /** Sender of the thread's first message. */
  root: string;
  /** In order of first appearance. */
  nodes: GraphNode[];
  subconversations: Subconversation[];
  edges: GraphEdge[];
  /** Claude subagents the thread's turns used (ADR 0048); filled by the route. */
  subagents: SubagentUse[];
};

const isSource = (id: string) =>
  id.startsWith("source:") || id.startsWith("schedule:");

const isOutside = (id: string) => id === "human" || isSource(id);

const kindOf = (id: string): GraphNode["kind"] =>
  id === "human" ? "human" : isSource(id) ? "source" : "agent";

/** The id of the conversation a message belongs to: a pair key, or its outside sender. */
const conversationOf = (m: Envelope) =>
  isOutside(m.from) ? m.from : pairKey(m.from, m.to);

export const pairKey = (a: string, b: string) => [a, b].sort().join("~");

/**
 * Builds the graph from a thread's messages, oldest first. The parent of a
 * subconversation comes from its first message's `cause`; a message from
 * before causes were stored falls back to the latest earlier message
 * delivered to its sender.
 */
export function threadGraph(
  thread: string,
  messages: Envelope[],
): ThreadGraph | null {
  const first = messages[0];
  if (!first) return null;
  const byId = new Map(messages.map((m) => [m.id, m]));
  const nodes = new Map<string, GraphNode>();
  const subs = new Map<string, Subconversation>();
  const edges: GraphEdge[] = [];
  const outsideEdges = new Set<string>();
  const addNode = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { id, kind: kindOf(id) });
  };

  const causeOf = (m: Envelope, index: number): Envelope | undefined => {
    if (m.cause) return byId.get(m.cause);
    for (let i = index - 1; i >= 0; i--) {
      const earlier = messages[i];
      if (earlier && earlier.to === m.from) return earlier;
    }
    return undefined;
  };

  messages.forEach((m, index) => {
    addNode(m.from);
    addNode(m.to);
    if (isOutside(m.from)) {
      const key = `${m.from}>${m.to}`;
      if (!outsideEdges.has(key)) {
        outsideEdges.add(key);
        edges.push({ from: m.from, to: m.to, subconversation: null });
      }
      return;
    }
    const id = pairKey(m.from, m.to);
    const sub = subs.get(id);
    if (sub) {
      sub.count += 1;
      sub.last = m.createdAt;
      return;
    }
    const cause = causeOf(m, index);
    const [a, b] = [m.from, m.to].sort() as [string, string];
    subs.set(id, {
      id,
      a,
      b,
      opener: m.from,
      parent: cause ? conversationOf(cause) : first.from,
      count: 1,
      first: m.createdAt,
      last: m.createdAt,
    });
    edges.push({ from: m.from, to: m.to, subconversation: id });
  });

  return {
    thread,
    root: first.from,
    nodes: [...nodes.values()],
    subconversations: [...subs.values()],
    edges,
    subagents: [],
  };
}

/** The messages of one conversation: between two agents, or from an outside sender to an agent. */
export function conversationMessages<T extends Envelope>(
  messages: T[],
  a: string,
  b: string,
): T[] {
  return messages.filter(
    (m) => (m.from === a && m.to === b) || (m.from === b && m.to === a),
  );
}
