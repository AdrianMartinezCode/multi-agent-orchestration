import { liveUse, runningTurns, shownState, type UiState } from "../model.ts";
import type { AgentCard } from "../wire.ts";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Avatar, Status } from "./ui.tsx";

type CardProps = {
  state: UiState;
  agent: AgentCard;
  onDetails: (id: string) => void;
};

const list = (ids: string[] | undefined) =>
  ids?.length ? ids.join(", ") : "nobody";

function Card({ state, agent, onDetails }: CardProps) {
  const running = runningTurns(state, agent);
  return (
    <article className="card agent-card" aria-label={agent.name ?? agent.id}>
      <div className="card-head">
        <Avatar id={agent.id} />
        <h3>{agent.name ?? agent.id}</h3>
        {agent.route === "claude-code" && (
          <span className="badge">claude-code</span>
        )}
        <Status
          state={agent.error ? "broken" : shownState(state, agent)}
          count={running}
        />
      </div>
      {agent.error ? (
        <p className="error">{agent.error}</p>
      ) : (
        <dl className="facts">
          <dt>Model</dt>
          <dd>{agent.model ?? agent.route ?? "default"}</dd>
          <dt>Can message</dt>
          <dd>{list(agent.canMessage)}</dd>
          <dt>Reaches</dt>
          <dd>{list(agent.reaches)}</dd>
        </dl>
      )}
      <LiveMetrics uses={liveUse(state, agent.id)} />
      <div className="card-foot">
        <span className="muted">
          {[
            running > 0 && `${running} running`,
            agent.queued > 0 && `${agent.queued} queued`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <button
          type="button"
          className="btn secondary sm"
          aria-label={`details of ${agent.id}`}
          onClick={() => onDetails(agent.id)}
        >
          Details
        </button>
      </div>
    </article>
  );
}

type Props = { state: UiState; onDetails: (id: string) => void };

/** The Agents view: every agent as a card (ADR 0060). */
export function AgentBoard({ state, onDetails }: Props) {
  return (
    <main className="view agents-view" aria-label="Agents">
      <h2 className="view-title">Agents</h2>
      <div className="agent-grid">
        {state.agents.map((a) => (
          <Card key={a.id} state={state} agent={a} onDetails={onDetails} />
        ))}
      </div>
    </main>
  );
}
