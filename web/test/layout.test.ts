import { describe, expect, it } from "vitest";
import { layoutGraph, NODE_H, NODE_W } from "../src/layout.ts";
import type { GraphEdge, ThreadGraph } from "../src/wire.ts";

const graph = (
  ids: string[],
  edges: [string, string][],
  root = "human",
): ThreadGraph => ({
  thread: "t1",
  root,
  nodes: ids.map((id) => ({
    id,
    kind:
      id === "human" || id.startsWith("source:")
        ? id === "human"
          ? "human"
          : "source"
        : "agent",
  })),
  subconversations: [],
  edges: edges.map(
    ([from, to]): GraphEdge => ({ from, to, subconversation: `${from}~${to}` }),
  ),
  subagents: [],
});

const overlap = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.x < b.x + NODE_W &&
  b.x < a.x + NODE_W &&
  a.y < b.y + NODE_H &&
  b.y < a.y + NODE_H;

const noOverlap = (nodes: { x: number; y: number }[]) => {
  for (const [i, a] of nodes.entries()) {
    for (const b of nodes.slice(i + 1)) expect(overlap(a, b)).toBe(false);
  }
};

describe("layoutGraph", () => {
  it("places a chain one column per hop", () => {
    const l = layoutGraph(
      graph(
        ["human", "a", "b", "c"],
        [
          ["human", "a"],
          ["a", "b"],
          ["b", "c"],
        ],
      ),
    );
    expect(l.nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3]);
    expect(new Set(l.nodes.map((n) => n.y)).size).toBe(1);
    expect(
      l.edges.every((e) => e.path.startsWith("M") && e.path.includes("H")),
    ).toBe(true);
    noOverlap(l.nodes);
  });

  it("stacks a fan-out in one column, in order of first appearance", () => {
    const l = layoutGraph(
      graph(
        ["human", "a", "b", "c", "d"],
        [
          ["human", "a"],
          ["a", "b"],
          ["a", "c"],
          ["a", "d"],
        ],
      ),
    );
    const col = l.nodes.filter((n) => n.depth === 2);
    expect(col.map((n) => n.id)).toEqual(["b", "c", "d"]);
    expect(col[0]?.y).toBeLessThan(col[1]?.y ?? 0);
    noOverlap(l.nodes);
    expect(l.height).toBeGreaterThan((col[2]?.y ?? 0) + NODE_H);
  });

  it("keeps an agent reached twice as one node and curves the extra edge", () => {
    const l = layoutGraph(
      graph(
        ["human", "a", "b", "c"],
        [
          ["human", "a"],
          ["a", "b"],
          ["b", "c"],
          ["a", "c"],
          ["c", "b"],
        ],
      ),
    );
    expect(l.nodes).toHaveLength(4);
    expect(l.nodes.find((n) => n.id === "c")?.depth).toBe(2);
    const back = l.edges.find((e) => e.from === "c" && e.to === "b");
    expect(back?.path).toContain("C");
    noOverlap(l.nodes);
  });

  it("puts each subagent in the column after its agent, without overlaps", () => {
    const g = {
      ...graph(
        ["human", "planner", "coder"],
        [
          ["human", "planner"],
          ["planner", "coder"],
        ],
      ),
      subagents: [
        { agent: "planner", type: "Explore", turns: 1, calls: 2 },
        { agent: "coder", type: "Plan", turns: 2, calls: 0 },
        { agent: "ghost", type: "Explore", turns: 1, calls: 0 },
      ],
    };
    const l = layoutGraph(g);
    const at = (id: string) => l.nodes.find((n) => n.id === id);
    expect(l.subagents.map((s) => s.type)).toEqual(["Explore", "Plan"]);
    const [explore, plan] = l.subagents;
    expect(explore?.x).toBe(at("coder")?.x); // planner's next column
    expect(plan?.x).toBeGreaterThan(at("coder")?.x ?? 0);
    expect(overlap(explore as never, at("coder") as never)).toBe(false);
    expect(
      explore?.path.startsWith(`M${(at("planner")?.x ?? 0) + NODE_W},`),
    ).toBe(true);
    expect(l.width).toBeGreaterThanOrEqual((plan?.x ?? 0) + NODE_W);
  });

  it("puts outside senders the root cannot reach in column 0", () => {
    const l = layoutGraph(
      graph(
        ["source:ci", "a", "human"],
        [
          ["source:ci", "a"],
          ["human", "a"],
        ],
        "source:ci",
      ),
    );
    expect(l.nodes.map((n) => `${n.id}:${n.depth}`)).toEqual([
      "source:ci:0",
      "a:1",
      "human:0",
    ]);
    noOverlap(l.nodes);
  });
});
