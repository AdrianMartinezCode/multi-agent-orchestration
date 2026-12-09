import { isOutside, type Pair, samePair } from "../chat.ts";
import { flowOutline } from "../outline.ts";
import type { ThreadGraph } from "../wire.ts";
import { Avatar, Icon, type Shown, Status, who } from "./ui.tsx";

export type SubagentChoice = { agent: string; type: string };

type Props = {
  graph: ThreadGraph;
  /** Agent id → shown state. */
  states: Record<string, Shown>;
  selected: Pair | null;
  selectedSubagent: SubagentChoice | null;
  onSelect: (pair: Pair) => void;
  onSubagent: (s: SubagentChoice) => void;
  onDetails: (agent: string) => void;
};

const INDENT_PX = 18;

/** The thread's subconversations as an indented outline (ADR 0060, replaces the SVG tree of ADR 0044). */
export function FlowTree({
  graph,
  states,
  selected,
  selectedSubagent,
  onSelect,
  onSubagent,
  onDetails,
}: Props) {
  const rows = flowOutline(graph);
  return (
    <ul className="flow-tree" aria-label="Subconversations">
      <li className="flow-root">
        <Avatar id={graph.root} />
        <b>{who(graph.root)}</b>
      </li>
      {rows.map((r) => {
        const pad = { paddingLeft: `${(r.depth + 1) * INDENT_PX}px` };
        if (r.kind === "subagent") {
          const chosen =
            selectedSubagent?.agent === r.agent &&
            selectedSubagent.type === r.type;
          const calls = `${r.calls} tool call${r.calls === 1 ? "" : "s"}`;
          return (
            <li key={r.key} className="flow-item" style={pad}>
              <button
                type="button"
                className={`flow-row subagent${chosen ? " selected" : ""}`}
                aria-current={chosen ? "true" : undefined}
                aria-label={`${r.agent} used subagent ${r.type} in ${r.turns} turn${r.turns === 1 ? "" : "s"}, ${calls}`}
                onClick={() => onSubagent({ agent: r.agent, type: r.type })}
              >
                <svg
                  className="sub-icon"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <rect x="2.5" y="2.5" width="8" height="8" rx="1.5" />
                  <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
                </svg>
                <span className="name">{r.type}</span>
                <span className="muted">
                  subagent · {r.turns} turn{r.turns === 1 ? "" : "s"} · {calls}
                </span>
              </button>
            </li>
          );
        }
        const chosen = samePair(selected, r.pair);
        const label = `${r.from} → ${r.agent}${r.count ? `, ${r.count} ${r.count === 1 ? "message" : "messages"}` : ""}`;
        return (
          <li key={r.key} className="flow-item" style={pad}>
            <button
              type="button"
              className={`flow-row${chosen ? " selected" : ""}`}
              aria-current={chosen ? "true" : undefined}
              aria-label={label}
              onClick={() => onSelect(r.pair)}
            >
              <Avatar id={r.agent} />
              <span className="name">{r.agent}</span>
              {/* A state word on every row: idle says so, not by being blank. */}
              {!isOutside(r.agent) && (
                <Status state={states[r.agent] ?? "idle"} />
              )}
              {r.count !== undefined && (
                <span className="count">
                  {r.count} {r.count === 1 ? "message" : "messages"}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn ghost sm details-btn"
              aria-label={`Details of ${r.agent}`}
              title={`Open ${r.agent}'s details`}
              onClick={() => onDetails(r.agent)}
            >
              Details
              <Icon.Details aria-hidden="true" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
