import { shownState, type UiState } from "../model.ts";
import type { AgentCard } from "../wire.ts";

function Card({ state, agent }: { state: UiState; agent: AgentCard }) {
  const shown = agent.error ? "error" : shownState(state, agent);
  const label = agent.error
    ? "broken"
    : shown === "waiting"
      ? "needs you"
      : shown;
  const list = (ids: string[] | undefined) =>
    ids?.length ? ids.join(", ") : "nobody";
  return (
    <div className="card">
      <div className="top">
        <span className="name">
          {agent.name ?? agent.id}
          {agent.route === "claude-code" && (
            <span className="badge">claude-code</span>
          )}
        </span>
        <span className={`state ${shown}`}>{label}</span>
      </div>
      <div className="meta">
        {agent.error ??
          `${agent.model ?? agent.route ?? ""} · can message: ${list(agent.canMessage)} · reaches: ${list(agent.reaches)}`}
      </div>
      {agent.queued > 0 && <div className="meta">{agent.queued} queued</div>}
    </div>
  );
}

export function AgentBoard({ state }: { state: UiState }) {
  return (
    <section>
      <h2>Agents</h2>
      {state.agents.map((a) => (
        <Card key={a.id} state={state} agent={a} />
      ))}
    </section>
  );
}
