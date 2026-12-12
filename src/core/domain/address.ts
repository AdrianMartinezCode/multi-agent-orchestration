// Addresses: `team:<id>` names a team wherever an agent id is accepted, and
// resolves to the team's lead before the gate sees anything (ADR 0096).
import { join } from "node:path";
import type { TeamLoad } from "./team.ts";
import type { Action, AgentId, TeamId } from "./types.ts";

export const TEAM_PREFIX = "team:";

export type Target = { agent: AgentId; team?: TeamId };

/** Where the teams are read from: the definitions port has this shape. */
export type TeamSource = {
  /** The `teams/` folder, to tell which load error belongs to which team. */
  readonly teamsDir: string;
  teams(): TeamLoad;
};

/** `team:<id>` becomes that team's lead; any other string is returned as the agent id, unchecked. */
export function resolveTarget(
  source: TeamSource,
  target: string,
): Target | { error: string } {
  if (!target.startsWith(TEAM_PREFIX)) return { agent: target };
  const id = target.slice(TEAM_PREFIX.length);
  const { teams, errors } = source.teams();
  const team = teams.find((t) => t.id === id);
  if (team) return { agent: team.lead, team: id };
  const folder = join(source.teamsDir, id);
  const broken = id
    ? errors.find((e) => e.file.startsWith(`${folder}/`))
    : undefined;
  return {
    error: `unknown team '${id}'${broken ? ` (${broken.message})` : ""}`,
  };
}

/** Rewrites `send_message.to` or `create_task.agent` when it is `team:<id>`; other actions pass through. */
export function resolveAction(
  source: TeamSource,
  action: Action,
): { action: Action; team?: TeamId } | { error: string } {
  if (action.kind !== "send_message" && action.kind !== "create_task") {
    return { action };
  }
  const target = resolveTarget(
    source,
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
