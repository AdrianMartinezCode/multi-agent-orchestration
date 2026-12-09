import type { UiState } from "../model.ts";
import { rosterGroups } from "../teams.ts";
import type { AgentCard, ThreadSummary } from "../wire.ts";
import { Card } from "./AgentCardView.tsx";
import { TeamWorkflows } from "./WorkflowChip.tsx";

export { handsTo, takesFrom } from "./AgentCardView.tsx";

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
              <TeamWorkflows names={g.team?.workflows} />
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
