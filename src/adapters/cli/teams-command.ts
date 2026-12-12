import { teamRoles } from "../../core/domain/team.ts";
import { loadAgents } from "../definitions/agents.ts";
import { loadTeams } from "../definitions/teams.ts";
import type { CommandContext } from "./commands.ts";

/**
 * Prints every team with its lead and members, each broken team file with its
 * error, and the agents in no team (ADR 0096). It only reports: a broken team
 * file does not change the exit code.
 */
export function teams(ctx: CommandContext, json: boolean): void {
  const load = loadTeams(ctx.agentsDir);
  const inTeam = teamRoles(load.teams);
  const noTeam = loadAgents(ctx.agentsDir)
    .map((a) => a.id)
    .filter((id) => !inTeam.has(id))
    .sort();
  if (json) {
    ctx.out(
      JSON.stringify(
        {
          teams: load.teams.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            lead: t.lead,
            members: t.members,
          })),
          errors: load.errors.map((e) => ({
            file: e.file,
            message: e.message,
          })),
          noTeam,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (load.teams.length === 0) ctx.out("teams: none");
  for (const t of load.teams) {
    ctx.out(`${t.id}  ${t.name}  (lead: ${t.lead})`);
    ctx.out(`  ${t.description}`);
    ctx.out(`  members: ${t.members.join(", ")}`);
  }
  if (load.errors.length > 0) {
    ctx.out("broken:");
    for (const e of load.errors) ctx.out(`  ${e.message}`);
  }
  ctx.out(`no team: ${noTeam.length > 0 ? noTeam.join(", ") : "none"}`);
}
