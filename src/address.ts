// Addresses: `team:<id>` names a team wherever an agent id is accepted, and
// resolves to the team's lead before the gate sees anything (ADR 0096).
import { join } from "node:path";
import type { Action, AgentId, TeamId } from "./core/domain/types.ts";
import { loadTeams, teamsDirFor } from "./teams.ts";

export const TEAM_PREFIX = "team:";

export type Target = { agent: AgentId; team?: TeamId };

/** `team:<id>` becomes that team's lead; any other string is returned as the agent id, unchecked. */
export function resolveTarget(
  agentsDir: string,
  target: string,
): Target | { error: string } {
  if (!target.startsWith(TEAM_PREFIX)) return { agent: target };
  const id = target.slice(TEAM_PREFIX.length);
  const { teams, errors } = loadTeams(agentsDir);
  const team = teams.find((t) => t.id === id);
  if (team) return { agent: team.lead, team: id };
  const folder = join(teamsDirFor(agentsDir), id);
  const broken = id
    ? errors.find((e) => e.file.startsWith(`${folder}/`))
    : undefined;
  return {
    error: `unknown team '${id}'${broken ? ` (${broken.message})` : ""}`,
  };
}

/** Rewrites `send_message.to` or `create_task.agent` when it is `team:<id>`; other actions pass through. */
export function resolveAction(
  agentsDir: string,
  action: Action,
): { action: Action; team?: TeamId } | { error: string } {
  if (action.kind !== "send_message" && action.kind !== "create_task") {
    return { action };
  }
  const target = resolveTarget(
    agentsDir,
    action.kind === "send_message" ? action.to : action.agent,
  );
  if ("error" in target) return target;
  if (!target.team) return { action };
  return {
    action:
      action.kind === "send_message"
        ? { ...action, to: target.agent }
        : { ...action, agent: target.agent },
    team: target.team,
  };
}
