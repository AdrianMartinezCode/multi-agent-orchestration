import { useState } from "react";
import type { Decision } from "../../../src/contract/gate.ts";
import { api } from "../api.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import { DecisionChip, GateLink, when } from "./GateBits.tsx";
import { AgentOrigin } from "./OriginChip.tsx";

type Props = {
  query: Record<string, string>;
  agents: string[];
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

/** The default shows asks and denials; allows are behind a filter (decided at approval). */
const MODES = [
  { id: "ask,deny", label: "Asks and denials" },
  { id: "allow", label: "Allows" },
  { id: "all", label: "All" },
] as const;

/** Gate decisions, newest first, filterable; each row opens its trace. */
export function DecisionList({ query, agents, onRoute }: Props) {
  const agent = query.agent ?? "";
  const rule = query.rule ?? "";
  const mode = query.decision ?? "ask,deny";
  const decision = mode === "all" ? "" : mode;
  const key = `gl:${agent}:${rule}:${mode}`;
  const [tries, setTries] = useState(0);
  const first = useFetched(
    () => api.gateDecisions({ agent, decision, rule }),
    `${key}:${tries}`,
  );
  const [more, setMore] = useState<{
    key: string;
    rows: Decision[];
    next?: number;
  } | null>(null);
  const extra = more?.key === key ? more : null;
  const rows = [...(first.data?.decisions ?? []), ...(extra?.rows ?? [])];
  const next = extra ? extra.next : first.data?.next;

  const set = (patch: Record<string, string | null>) => {
    const q = { ...query };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") delete q[k];
      else q[k] = v;
    }
    onRoute(
      {
        view: "gate",
        id: "decisions",
        ...(Object.keys(q).length > 0 && { query: q }),
      },
      { replace: true },
    );
  };
  const loadMore = () => {
    if (next === undefined) return;
    api.gateDecisions({ agent, decision, rule, before: next }).then((page) =>
      setMore({
        key,
        rows: [...(extra?.rows ?? []), ...page.decisions],
        ...(page.next !== undefined && { next: page.next }),
      }),
    );
  };

  return (
    <div className="gt-list">
      {/* biome-ignore lint/a11y/useSemanticElements: a filter row, not a form group */}
      <div className="gt-filters" role="group" aria-label="Filter decisions">
        <label>
          Agent
          <select
            value={agent}
            onChange={(e) => set({ agent: e.target.value })}
          >
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        {/* biome-ignore lint/a11y/useSemanticElements: a segmented toggle, not a form group */}
        <div className="gt-seg" role="group" aria-label="Decision">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={mode === m.id}
              onClick={() =>
                set({ decision: m.id === "ask,deny" ? null : m.id })
              }
            >
              {m.label}
            </button>
          ))}
        </div>
        <label>
          Rule
          <input
            type="search"
            value={rule}
            placeholder="e.g. tainted_thread/1"
            onChange={(e) => set({ rule: e.target.value })}
          />
        </label>
      </div>
      {first.error && (
        <p className="gt-note bad" role="alert">
          Could not load the decisions: {first.error}.{" "}
          <button
            type="button"
            className="btn sm"
            onClick={() => setTries((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      )}
      {first.data && rows.length === 0 && (
        <div className="empty">
          <p>
            {Object.keys(query).length > 0
              ? "No decisions match these filters."
              : "No gate decisions yet. They appear here as agents act."}
          </p>
          {Object.keys(query).length === 0 && (
            <p className="muted">
              This shows asks and denials. Allowed decisions are under Allows.
            </p>
          )}
          {Object.keys(query).length > 0 && (
            <button
              type="button"
              className="btn sm"
              onClick={() =>
                onRoute({ view: "gate", id: "decisions" }, { replace: true })
              }
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <>
          <p className="muted gt-total">
            {rows.length} {rows.length === 1 ? "decision" : "decisions"}
          </p>
          <div className="gt-table-wrap">
            <table className="gt-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Time</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Action term</th>
                  <th scope="col">Decision</th>
                  <th scope="col">Rule</th>
                  <th scope="col">Layer</th>
                  <th scope="col">Thread</th>
                  <th scope="col">Trace</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <GateLink
                        to={{
                          view: "gate",
                          id: "decisions",
                          sub: String(d.id),
                        }}
                        onOpen={onRoute}
                      >
                        #{d.id}
                      </GateLink>
                    </td>
                    <td>{when(d.at)}</td>
                    <td>
                      {d.agent} <AgentOrigin id={d.agent} />
                    </td>
                    <td className="gt-term" title={d.action}>
                      <code>{d.action}</code>
                    </td>
                    <td>
                      <DecisionChip d={d.decision} />
                    </td>
                    <td>{d.rule}</td>
                    <td>{d.layer ?? "unknown"}</td>
                    <td>{d.threadId ?? "none"}</td>
                    <td>{d.traced ? "Recorded" : "Not recorded"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {next !== undefined && (
            <button type="button" className="btn" onClick={loadMore}>
              Show 50 more
            </button>
          )}
        </>
      )}
    </div>
  );
}
