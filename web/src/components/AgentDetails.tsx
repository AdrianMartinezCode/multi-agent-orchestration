import { useAgent } from "../hooks/data.ts";
import type { LiveUse } from "../model.ts";
import type { TeamView } from "../wire.ts";
import { AgentActivity } from "./AgentActivity.tsx";
import { AgentDefinition } from "./AgentDefinition.tsx";
import { Drawer } from "./Drawer.tsx";

type Props = {
  id: string;
  /** Running turns' metrics from live events; newer than the fetched `live` (ADR 0053). */
  live?: LiveUse[];
  /** To name the agent's team; the id shows when it is not loaded. */
  teams?: TeamView[];
  onClose: () => void;
};

/** Everything about one agent, from `GET /api/agents/:id` (ADR 0045). */
export function AgentDetails({ id, live = [], teams = [], onClose }: Props) {
  const { data: details, error } = useAgent(id);

  // Live events win; after a reload, the server's last known metrics fill in.
  const running: LiveUse[] =
    live.length > 0
      ? live
      : (details?.live ?? []).flatMap((t) =>
          t.metrics
            ? [{ messageId: t.messageId, thread: t.thread, metrics: t.metrics }]
            : [],
        );
  return (
    <Drawer title={`Agent ${id}`} onClose={onClose}>
      <div className="details">
        {error && <p className="error">{error}</p>}
        {!details ? (
          !error && <p className="hint">Loading…</p>
        ) : (
          <>
            <AgentDefinition def={details.definition} teams={teams} />

            <section aria-label="Rules">
              <h3>Rules</h3>
              <p className="hint">
                Facts the gate gets about this agent, read from agent.md on
                every decision:
              </p>
              <ul className="facts">
                {details.rules.facts.map((f) => (
                  <li key={f}>
                    <code>{f}</code>
                  </li>
                ))}
              </ul>
              <p>
                Reaches by message:{" "}
                {details.rules.reaches.join(", ") || "nobody"}
              </p>
              <p>
                Rule files:{" "}
                {details.rules.files.map((f) => `rules/${f}`).join(", ") ||
                  "none listed"}
              </p>
            </section>

            <AgentActivity details={details} running={running} />
          </>
        )}
      </div>
    </Drawer>
  );
}
