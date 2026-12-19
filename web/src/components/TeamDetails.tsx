import { useState } from "react";
import type { AgentCard, TeamView } from "../wire.ts";
import { Drawer } from "./Drawer.tsx";
import { AgentEvals } from "./evals/AgentEvals.tsx";
import { Tabs, tabIds } from "./evals/Tabs.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { RouteLink } from "./RouteLink.tsx";
import { Avatar, Status } from "./ui.tsx";
import { TeamWorkflows } from "./WorkflowChip.tsx";

const TEAM_TABS = ["overview", "members", "evals"] as const;
type TeamTab = (typeof TEAM_TABS)[number];

/** A tab named in the address; anything unknown opens Overview. */
export const readTeamTab = (raw: string | undefined): TeamTab =>
  TEAM_TABS.find((t) => t === raw) ?? "overview";

type Props = {
  team: TeamView;
  /** Every loaded agent, to name the members. */
  agents: AgentCard[];
  /** Each agent's shown state (a key of status.ts). */
  states: Record<string, string>;
  tab?: string | undefined;
  onTab?: (tab: string) => void;
  onOpenAgent: (id: string) => void;
  onClose: () => void;
};

/** A team in a drawer: who leads and what it runs, then its members (ADR 0096). */
export function TeamDetails({
  team,
  agents,
  states,
  tab,
  onTab,
  onOpenAgent,
  onClose,
}: Props) {
  const [kept, setKept] = useState<TeamTab>(readTeamTab(tab));
  const current = tab === undefined ? kept : readTeamTab(tab);
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const base = `team-${team.id}`;
  return (
    <Drawer
      title={team.name}
      label={`Team ${team.id}`}
      onClose={onClose}
      before={<Avatar id={team.id} />}
      after={<OriginChip plugin={team.plugin} />}
      scrollKey={current}
      tabs={
        <Tabs
          label={`${team.name} sections`}
          idBase={base}
          selected={current}
          onSelect={(next) => {
            setKept(readTeamTab(next));
            onTab?.(next);
          }}
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "members", label: "Members", count: team.members.length },
            { id: "evals", label: "Evals" },
          ]}
        />
      }
    >
      <div
        className="details"
        role="tabpanel"
        id={tabIds(base, current).panel}
        aria-labelledby={tabIds(base, current).tab}
      >
        {current === "evals" ? (
          <AgentEvals target={`team:${team.id}`} name={team.name} />
        ) : current === "overview" ? (
          <>
            <p className="origin-line">
              <code className="mono">team:{team.id}</code>
              <span>lead: {nameOf(team.lead)}</span>
            </p>
            {team.description && (
              <section className="card" aria-label="About">
                <h3>About</h3>
                <p>{team.description}</p>
              </section>
            )}
            <TeamWorkflows names={team.workflows} />
          </>
        ) : (
          <ul className="team-members" aria-label="Members">
            {team.members.map((id) => (
              <li key={id}>
                <Avatar id={id} />
                <RouteLink
                  to={{ view: "agents", id }}
                  onOpen={() => onOpenAgent(id)}
                >
                  {nameOf(id)}
                </RouteLink>
                <code className="mono">{id}</code>
                {id === team.lead && <span className="muted">lead</span>}
                {states[id] && <Status state={states[id]} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
