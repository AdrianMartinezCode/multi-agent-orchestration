import type { GraphNode, ThreadGraph } from "./wire.ts";

// Hand-drawn tree layout for the subconversation graph (ADR 0044):
// column = distance from the root, row = order of first appearance.

export const NODE_W = 128;
export const NODE_H = 34;
const COL_GAP = 64;
const ROW_GAP = 18;
const PAD = 12;

export type PlacedNode = GraphNode & { x: number; y: number; depth: number };

export type PlacedEdge = {
  from: string;
  to: string;
  subconversation: string | null;
  /** SVG path data. */
  path: string;
  /** Where the message count goes. */
  labelX: number;
  labelY: number;
};

export type Layout = {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
};

/** Breadth-first distance from the root; nodes it cannot reach (other outside senders) sit in column 0. */
function depths(graph: ThreadGraph): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const e of graph.edges)
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const depth = new Map<string, number>([[graph.root, 0]]);
  const queue = [graph.root];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const d = depth.get(id) ?? 0;
    for (const next of out.get(id) ?? []) {
      if (!depth.has(next)) {
        depth.set(next, d + 1);
        queue.push(next);
      }
    }
  }
  for (const n of graph.nodes) if (!depth.has(n.id)) depth.set(n.id, 0);
  return depth;
}

export function layoutGraph(graph: ThreadGraph): Layout {
  const depth = depths(graph);
  const rowsUsed = new Map<number, number>();
  const nodes: PlacedNode[] = graph.nodes.map((n) => {
    const d = depth.get(n.id) ?? 0;
    const row = rowsUsed.get(d) ?? 0;
    rowsUsed.set(d, row + 1);
    return {
      ...n,
      depth: d,
      x: PAD + d * (NODE_W + COL_GAP),
      y: PAD + row * (NODE_H + ROW_GAP),
    };
  });
  const at = new Map(nodes.map((n) => [n.id, n]));

  const edges: PlacedEdge[] = graph.edges.flatMap((e) => {
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (!a || !b) return [];
    if (b.depth > a.depth) {
      // Forward: out of the right side, elbow, into the left side.
      const x1 = a.x + NODE_W;
      const y1 = a.y + NODE_H / 2;
      const x2 = b.x;
      const y2 = b.y + NODE_H / 2;
      const mid = x1 + COL_GAP / 2;
      return [
        {
          ...e,
          path: `M${x1},${y1} H${mid} V${y2} H${x2}`,
          labelX: mid + (x2 - mid) / 2,
          labelY: y2 - 4,
        },
      ];
    }
    // Back or sideways (an agent reached twice): a curve below both nodes.
    const x1 = a.x + NODE_W / 2;
    const y1 = a.y + NODE_H;
    const x2 = b.x + NODE_W / 2;
    const y2 = b.y + NODE_H;
    const low = Math.max(y1, y2) + ROW_GAP;
    return [
      {
        ...e,
        path: `M${x1},${y1} C${x1},${low} ${x2},${low} ${x2},${y2}`,
        labelX: (x1 + x2) / 2,
        labelY: low - 2,
      },
    ];
  });

  const width = Math.max(...nodes.map((n) => n.x + NODE_W), 0) + PAD;
  const height = Math.max(...nodes.map((n) => n.y + NODE_H), 0) + PAD + ROW_GAP;
  return { nodes, edges, width, height };
}
