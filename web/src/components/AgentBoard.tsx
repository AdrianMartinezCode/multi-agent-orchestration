import { liveUse, runningTurns, shownState, type UiState } from "../model.ts";
import type { AgentCard } from "../wire.ts";
import { LiveMetrics } from "./LiveMetrics.tsx";

type CardProps = {
  state: UiState;
  agent: AgentCard;
  onDetails: (id: string) => void;
};

function Card({ state, agent, onDetails }: CardProps) {
  const shown = agent.error ? "error" : shownState(state, agent);
  const running = runningTurns(state, agent);
  const label = agent.error
    ? "broken"
    : shown === "waiting"
      ? "needs you"
      : shown === "thinking" && running > 1
        ? `thinking · ${running}`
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
      <LiveMetrics uses={liveUse(state, agent.id)} />
      <div className="meta card-foot">
        <span>{agent.queued > 0 ? `${agent.queued} queued` : ""}</span>
        <button
          type="button"
          className="link"
          aria-label={`details of ${agent.id}`}
          onClick={() => onDetails(agent.id)}
        >
          details
        </button>
      </div>
    </div>
  );
}

type Props = { state: UiState; onDetails: (id: string) => void };

export function AgentBoard({ state, onDetails }: Props) {
  return (
    <section>
      <h2>Agents</h2>
      {state.agents.map((a) => (
        <Card key={a.id} state={state} agent={a} onDetails={onDetails} />
      ))}
    </section>
  );
}
