import { liveUse, runningTurns, shownState, type UiState } from "../model.ts";
import { rosterGroups } from "../teams.ts";
import { agentActivity, ago, plainTitle } from "../thread.ts";
import type { AgentCard, ThreadSummary } from "../wire.ts";
import { LiveMetrics } from "./LiveMetrics.tsx";
import { Avatar, Status } from "./ui.tsx";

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

function Card({ state, agent, lead, titles, onDetails, onThread }: CardProps) {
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

type Props = {
  state: UiState;
  threads: ThreadSummary[];
  onDetails: (id: string) => void;
  onThread: (thread: string) => void;
};

const count = (n: number) => `${n} agent${n === 1 ? "" : "s"}`;

/** Scroll a team's section into view and move focus to its heading. */
function goTo(headingId: string) {
  const heading = document.getElementById(headingId);
  if (!heading) return;
  heading.closest("section")?.scrollIntoView?.({ block: "start" });
  heading.focus({ preventScroll: true });
}

/**
 * The Agents view: every agent as a card, grouped by team like the Threads
 * rail, with a summary that jumps to each team (ADR 0060, 0096).
 */
export function AgentBoard({ state, threads, onDetails, onThread }: Props) {
  const titles = new Map(threads.map((t) => [t.id, t.title]));
  const card = (a: AgentCard, lead = false) => (
    <Card
      key={a.id}
      state={state}
      agent={a}
      lead={lead}
      titles={titles}
      onDetails={onDetails}
      onThread={onThread}
    />
  );
  if (state.agents.length === 0) {
    return (
      <main className="view agents-view" aria-label="Agents">
        <h2 className="view-title">Agents</h2>
        <div className="empty">
          <h2>No agents yet</h2>
          <p>
            Add a folder under <code>agents/</code> to create one.
          </p>
        </div>
      </main>
    );
  }
  // Without teams the board looks as it always did: one grid, no headings.
  if (state.teams.length === 0) {
    return (
      <main className="view agents-view" aria-label="Agents">
        <h2 className="view-title">Agents</h2>
        <div className="agent-grid">{state.agents.map((a) => card(a))}</div>
      </main>
    );
  }
  const groups = rosterGroups(state.agents, state.teams, { keepBroken: true });
  const nameOf = (id: string) =>
    state.agents.find((a) => a.id === id)?.name ?? id;
  return (
    <main className="view agents-view" aria-label="Agents">
      <h2 className="view-title with-index">Agents</h2>
      <ul className="team-index" aria-label="Teams">
        <li>{count(state.agents.length)} ·</li>
        {groups.map((g) => {
          const label = g.team?.name ?? "No team";
          return (
            <li key={g.team?.id ?? "none"}>
              <button
                type="button"
                className="btn ghost sm"
                aria-label={`Go to ${label}, ${count(g.agents.length)}`}
                onClick={() => goTo(`agents-team-${g.team?.id ?? "none"}`)}
              >
                {label} <span className="muted count">{g.agents.length}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {groups.map((g) => {
        const key = g.team?.id ?? "none";
        const heading = `agents-team-${key}`;
        return (
          <section key={key} className="team-section" aria-labelledby={heading}>
            <div className="team-head">
              <h3 id={heading} tabIndex={-1}>
                {g.team?.name ?? "No team"}
              </h3>
              {g.team && <span className="id">team:{g.team.id}</span>}
              <span className="meta">
                {g.team
                  ? `lead: ${nameOf(g.team.lead)} · ${count(g.agents.length)}`
                  : `${count(g.agents.length)} · reached only by their own id`}
              </span>
              {g.team?.description && (
                <p className="team-desc">{g.team.description}</p>
              )}
            </div>
            <div className="agent-grid">
              {g.agents.map((a) => card(a, g.team?.lead === a.id))}
            </div>
          </section>
        );
      })}
    </main>
  );
}
