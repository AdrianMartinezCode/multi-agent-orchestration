import { liveUse, runningTurns, shownState, type UiState } from "../model.ts";
import { agentActivity, ago, plainTitle } from "../thread.ts";
import type { AgentCard, ThreadSummary } from "../wire.ts";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Avatar, Status } from "./ui.tsx";

type CardProps = {
  state: UiState;
  agent: AgentCard;
  titles: Map<string, string>;
  onDetails: (id: string) => void;
  onThread: (thread: string) => void;
};

/** Threads shown per card; the rest are counted. */
const RECENT = 3;

const list = (ids: string[] | undefined) =>
  ids?.length ? ids.join(", ") : "nobody";

function Card({ state, agent, titles, onDetails, onThread }: CardProps) {
  const running = runningTurns(state, agent);
  const activity = agentActivity(state, agent.id);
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
          <dd>
            {agent.model ?? agent.route ?? "default"}
            {agent.modelKind && agent.modelKind !== "model" && (
              <span className="model-kind"> ({agent.modelKind})</span>
            )}
          </dd>
          <dt>Can message</dt>
          <dd>{list(agent.canMessage)}</dd>
          <dt>Reaches</dt>
          <dd>{list(agent.reaches)}</dd>
        </dl>
      )}
      <LiveMetrics uses={liveUse(state, agent.id)} />
      <div className="activity">
        <span className="muted">
          {activity.last
            ? `Last active ${ago(activity.last)} · ${activity.threads.length} thread${activity.threads.length === 1 ? "" : "s"}`
            : "No messages yet."}
        </span>
        {activity.threads.length > 0 && (
          <ul aria-label={`${agent.id}'s recent threads`}>
            {activity.threads.slice(0, RECENT).map((t) => (
              <li key={t}>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => onThread(t)}
                >
                  {plainTitle(titles.get(t) ?? t)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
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

type Props = {
  state: UiState;
  threads: ThreadSummary[];
  onDetails: (id: string) => void;
  onThread: (thread: string) => void;
};

/** The Agents view: every agent as a card (ADR 0060). */
export function AgentBoard({ state, threads, onDetails, onThread }: Props) {
  const titles = new Map(threads.map((t) => [t.id, t.title]));
  return (
    <main className="view agents-view" aria-label="Agents">
      <h2 className="view-title">Agents</h2>
      <div className="agent-grid">
        {state.agents.map((a) => (
          <Card
            key={a.id}
            state={state}
            agent={a}
            titles={titles}
            onDetails={onDetails}
            onThread={onThread}
          />
        ))}
      </div>
    </main>
  );
}
