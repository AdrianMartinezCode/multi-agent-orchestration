import type { KeyboardEvent } from "react";
import { isOutside, type Pair, samePair } from "../chat.ts";
import { type Layout, NODE_H, NODE_W, SUB_H } from "../layout.ts";
import type { ThreadGraph as Graph } from "../wire.ts";

type Props = {
  graph: Graph;
  layout: Layout;
  /** Agent id → shown state, for the node colour. */
  states: Record<string, string>;
  selected: Pair | null;
  onSelect: (pair: Pair) => void;
  /** The subagent node shown in the panel, if any. */
  selectedSubagent: { agent: string; type: string } | null;
  /** Shows a subagent node's runs (ADR 0052). */
  onSubagent: (s: { agent: string; type: string }) => void;
};

const onEnter = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/** The thread's subconversations as a hand-drawn SVG tree (ADR 0044). */
export function ThreadGraph({
  graph,
  layout,
  states,
  selected,
  onSelect,
  selectedSubagent,
  onSubagent,
}: Props) {
  const counts = new Map(graph.subconversations.map((s) => [s.id, s.count]));
  // Clicking a node opens the conversation it was first reached through.
  const incoming = (id: string): Pair | null => {
    const e = graph.edges.find((x) => x.to === id);
    return e ? { a: e.from, b: e.to } : null;
  };
  return (
    <svg
      className="graph"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      aria-labelledby="graph-title"
    >
      <title id="graph-title">Subconversations</title>
      {layout.edges.map((e) => {
        const pair = { a: e.from, b: e.to };
        const count = e.subconversation
          ? counts.get(e.subconversation)
          : undefined;
        const label = `${e.from} → ${e.to}${count ? `, ${count} messages` : ""}`;
        const select = () => onSelect(pair);
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
          <g
            key={`${e.from}>${e.to}`}
            className={`edge${samePair(selected, pair) ? " selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={label}
            onClick={select}
            onKeyDown={onEnter(select)}
          >
            <path className="hit" d={e.path} />
            <path className="line" d={e.path} />
            {count !== undefined && (
              <text x={e.labelX} y={e.labelY} textAnchor="middle">
                {count}
              </text>
            )}
          </g>
        );
      })}
      {layout.subagents.map((s) => {
        const open = () => onSubagent({ agent: s.agent, type: s.type });
        const chosen =
          selectedSubagent?.agent === s.agent &&
          selectedSubagent.type === s.type;
        const calls = `${s.calls} tool call${s.calls === 1 ? "" : "s"}`;
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
          <g
            key={`${s.agent}/${s.type}`}
            className={`subagent${chosen ? " selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`${s.agent} used subagent ${s.type} in ${s.turns} turn${s.turns === 1 ? "" : "s"}, ${calls}`}
            onClick={open}
            onKeyDown={onEnter(open)}
          >
            <path className="sub-line" d={s.path} />
            <rect
              className="sub-box"
              x={s.x}
              y={s.y}
              width={NODE_W}
              height={SUB_H}
              rx={4}
            />
            <text className="sub-label" x={s.x + 8} y={s.y + SUB_H / 2 + 4}>
              {s.type.length > 14 ? `${s.type.slice(0, 13)}…` : s.type}
              {s.calls > 0 && ` · ${s.calls}`}
            </text>
          </g>
        );
      })}
      {layout.nodes.map((n) => {
        const pair = incoming(n.id);
        const state = isOutside(n.id) ? n.kind : (states[n.id] ?? "idle");
        const select = () => pair && onSelect(pair);
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <button>
          <g
            key={n.id}
            className={`node ${n.kind} ${state}`}
            role="button"
            tabIndex={pair ? 0 : -1}
            aria-label={`${n.id} (${state})`}
            onClick={select}
            onKeyDown={onEnter(select)}
          >
            <rect x={n.x} y={n.y} width={NODE_W} height={NODE_H} rx={6} />
            <text x={n.x + 10} y={n.y + NODE_H / 2 + 4}>
              {n.id.length > 16 ? `${n.id.slice(0, 15)}…` : n.id}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
