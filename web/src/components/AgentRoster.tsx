import { runningTurns, shownState, type UiState } from "../model.ts";
import { Avatar, Status } from "./ui.tsx";

type Props = { state: UiState; onDetails: (id: string) => void };

/** One line per agent in the rail: who is busy, who needs the human (ADR 0060). */
export function AgentRoster({ state, onDetails }: Props) {
  return (
    <section className="rail-section roster" aria-label="Agents">
      <h2>Agents</h2>
      <ul>
        {state.agents.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              className="roster-row"
              title={`Open ${a.id}'s details`}
              onClick={() => onDetails(a.id)}
            >
              <Avatar id={a.id} />
              <span className="name">{a.name ?? a.id}</span>
              <Status
                state={a.error ? "broken" : shownState(state, a)}
                count={runningTurns(state, a)}
              />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
