// The teams `list_agents` returns next to the agents (ADR 0096): an outside
// session picks a team (`team:<id>`) or one agent.

import type { Definitions } from "../../../ports/definitions.ts";
import type { AgentId, TeamId } from "../../domain/types.ts";
import type { AgentEntry } from "../task-service.ts";

export type TeamEntry = {
  id: TeamId;
  name: string;
  description: string;
  lead: AgentId;
  /** Every member, the lead first. */
  members: AgentId[];
  /** Whether the lead accepts tasks from this caller, so `team:<id>` works. */
  acceptsTasks: boolean;
};

/**
 * Every valid team; `agents` is what `listAgents` returned for the same caller.
 * `scoped` leaves out the teams whose lead is not in `agents`, as when
 * `listAgents` was given a workspace (ADR 0164).
 */
export function listTeams(
  defs: Definitions,
  agents: AgentEntry[],
  scoped = false,
): TeamEntry[] {
  const teams = defs.teams().teams;
  return (
    scoped ? teams.filter((t) => agents.some((a) => a.id === t.lead)) : teams
  ).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    lead: t.lead,
    members: t.members,
    acceptsTasks: agents.find((a) => a.id === t.lead)?.acceptsTasks ?? false,
  }));
}
