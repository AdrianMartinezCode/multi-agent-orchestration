import { agentState, liveUse, runningTurns, type UiState } from "../model.ts";
import { agentActivity, ago, plainTitle } from "../thread.ts";
import type { AgentCard } from "../wire.ts";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Avatar, Status } from "./ui.tsx";
import { AgentWorkflows } from "./WorkflowChip.tsx";

type CardProps = {
  state: UiState;
  agent: AgentCard;
  /** The lead of the team whose section shows this card. */
  lead?: boolean;
  titles: Map<string, string>;
  onDetails: (id: string) => void;
  onThread: (thread: string) => void;
};

/** Threads shown per card; the rest are counted. */
const RECENT = 3;

const list = (ids: string[] | undefined) =>
  ids?.length ? ids.join(", ") : "nobody";

/** `accepts_tasks_from` in words: `*` is anyone, `external:*` any outside session. */
const WHO: Record<string, string> = {
  "*": "anyone",
  "external:*": "outside sessions",
  human: "you",
};
export const takesFrom = (ids: string[] | undefined) =>
  ids?.includes("*") ? "anyone" : list(ids?.map((id) => WHO[id] ?? id));

/** "any agent" when the gate allows every other loaded agent (ADR 0104). */
export const handsTo = (ids: string[] | undefined, others: string[]) =>
  others.length > 0 && others.every((id) => ids?.includes(id))
    ? "any agent"
    : list(ids);

/** One agent as a card: status, what it may do, its recent threads. */
export function Card({
  state,
  agent,
  lead,
  titles,
  onDetails,
  onThread,
}: CardProps) {
  const running = runningTurns(state, agent);
  const activity = agentActivity(state, agent.id);
  const others = state.agents
    .filter((a) => !a.error && a.id !== agent.id)
    .map((a) => a.id);
  return (
    <article className="card agent-card" aria-label={agent.name ?? agent.id}>
      <div className="card-head">
        <Avatar id={agent.id} />
        <h3>{agent.name ?? agent.id}</h3>
        {lead && <span className="badge">lead</span>}
        {agent.route === "claude-code" && (
          <span className="badge">claude-code</span>
        )}
        <Status state={agentState(state, agent)} count={running} />
      </div>
      <AgentWorkflows workflows={agent.workflows} />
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
          <dt>Takes tasks from</dt>
          <dd>{takesFrom(agent.acceptsTasksFrom)}</dd>
          <dt>Hands tasks to</dt>
          <dd>{handsTo(agent.handsTasksTo, others)}</dd>
          {agent.canMessage?.length ? (
            <>
              <dt>Messages</dt>
              <dd>{list(agent.canMessage)}</dd>
              <dt>Reaches by message</dt>
              <dd>{list(agent.reaches)}</dd>
            </>
          ) : null}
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
