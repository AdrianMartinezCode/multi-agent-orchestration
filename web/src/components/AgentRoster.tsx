import { runningTurns, shownState, type UiState } from "../model.ts";
import { rosterGroups } from "../teams.ts";
import type { AgentCard } from "../wire.ts";
import { Avatar, Status } from "./ui.tsx";

type Props = { state: UiState; onDetails: (id: string) => void };

function Row({
  state,
  agent: a,
  lead,
  onDetails,
}: {
  state: UiState;
  agent: AgentCard;
  lead: boolean;
  onDetails: (id: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="roster-row"
        title={`Open ${a.id}'s details`}
        onClick={() => onDetails(a.id)}
      >
        <Avatar id={a.id} />
        <span className="name">{a.name ?? a.id}</span>
        {lead && <span className="badge">lead</span>}
        <Status
          state={a.error ? "broken" : shownState(state, a)}
          count={runningTurns(state, a)}
        />
      </button>
    </li>
  );
}

/** One line per agent in the rail, grouped by team with the lead first (ADR 0060, 0096). */
export function AgentRoster({ state, onDetails }: Props) {
  const groups = rosterGroups(state.agents, state.teams);
  // Without teams the roster looks as it always did: one list, no headings.
  const plain = state.teams.length === 0;
  return (
    <section className="rail-section roster" aria-label="Agents">
      <h2>Agents</h2>
      {groups.map((g) => {
        const key = g.team?.id ?? "none";
        const heading = `team-${key}`;
        return (
          <div key={key} className="roster-group">
            {!plain && (
              <h3 id={heading} className="roster-team">
                {g.team?.name ?? "No team"}
                {g.team && <span className="muted"> team:{g.team.id}</span>}
              </h3>
            )}
            <ul {...(!plain && { "aria-labelledby": heading })}>
              {g.agents.map((a) => (
                <Row
                  key={a.id}
                  state={state}
                  agent={a}
                  lead={g.team?.lead === a.id}
                  onDetails={onDetails}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
