// The team block of an agent's instructions (ADR 0096): the lead sees its team,
// charter and members; a member sees one line. Built by `Agent.load()` from the
// folders on every turn, so an edit to `team.md` applies on the next turn.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentId, TeamId, TeamRole } from "./core/domain/types.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { loadTeams, type Team, teamRoles } from "./teams.ts";

/** The block for `self`, a member of `team`; `describe` gives a member's description. */
export function teamContext(
  team: Team,
  self: AgentId,
  describe: (id: AgentId) => string | undefined,
): string {
  const address = `team:${team.id}`;
  if (self !== team.lead) {
    return `## Your team\nYou are in ${team.name} (\`${address}\`); its lead is \`${team.lead}\`.`;
  }
  const members = team.members
    .filter((m) => m !== self)
    .map((m) => {
      const text = describe(m);
      return text ? `- \`${m}\`: ${text}` : `- \`${m}\``;
    });
  return [
    `## Your team: ${team.name} (${address})`,
    `You lead this team: what is addressed to \`${address}\` comes to you. Hand each step to a member with create_task.`,
    "",
    team.charter.trim(),
    "",
    "Members:",
    ...members,
  ].join("\n");
}

/** A member's `description` from its `agent.md`; none when missing or broken. */
function describeFromFile(agentsDir: string, id: AgentId): string | undefined {
  const file = join(agentsDir, id, "agent.md");
  try {
    if (!existsSync(file)) return undefined;
    const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const text = (data as { description?: unknown } | null)?.description;
    return typeof text === "string" && text.trim() ? text.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The team, role and block of one agent, or undefined: in no team, or its team
 * file is broken. Reads the members' frontmatter only, never their whole spec.
 */
export function teamFields(
  agentsDir: string,
  id: AgentId,
):
  | {
      team: TeamId;
      teamRole: TeamRole;
      teamContext: string;
      workflowNames: string[];
    }
  | undefined {
  const { teams } = loadTeams(agentsDir);
  const role = teamRoles(teams).get(id);
  const team = teams.find((t) => t.id === role?.team);
  if (!role || !team) return undefined;
  return {
    team: role.team,
    teamRole: role.role,
    teamContext: teamContext(team, id, (m) => describeFromFile(agentsDir, m)),
    workflowNames: team.workflowNames,
  };
}
