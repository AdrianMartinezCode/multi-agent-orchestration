// Reads `teams/<id>/team.md` (ADR 0096); the rules are in core/domain/team.ts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { teamContext } from "../../core/app/team-context.ts";
import type { TeamSource } from "../../core/domain/address.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginScope } from "../../core/domain/plugin-ids.ts";
import {
  frontmatterOpen,
  namedInBrokenTeam,
  parseTeam,
  type TeamLoad,
  teamRoles,
  teamsDirFor,
} from "../../core/domain/team.ts";
import type { AgentId, TeamId, TeamRole } from "../../core/domain/types.ts";
import { registry } from "../../features/registry.ts";
import { agentDirOf, agentNamesFor } from "./agent-names.ts";
import { splitFrontmatter } from "./frontmatter.ts";

/**
 * Every valid team, and an error for each folder that is not (missing `teams/` = none).
 * In a plugin (`scope`) a team is `<plugin>.<folder>` and its agents are the plugin's.
 */
export function loadTeams(
  agentsDir: string,
  teamsDir?: string,
  scope?: PluginScope,
): TeamLoad {
  const root = teamsDir ?? teamsDirFor(agentsDir);
  const load: TeamLoad = { teams: [], errors: [] };
  if (!existsSync(root)) return load;
  const agents = agentNamesFor(agentsDir, scope);
  const claimed = new Map<AgentId, TeamId>();
  let folders: string[];
  try {
    folders = readdirSync(root, { withFileTypes: true })
      .filter(
        (e) => e.isDirectory() && existsSync(join(root, e.name, "team.md")),
      )
      .map((e) => e.name)
      .sort();
  } catch (err) {
    load.errors.push(
      new AgentConfigError(
        root,
        null,
        `cannot read teams folder: ${(err as Error).message}`,
      ),
    );
    return load;
  }
  for (const folder of folders) {
    const dir = join(root, folder);
    const file = join(dir, "team.md");
    let text = "";
    try {
      const team = parseTeam(
        dir,
        () => {
          text = readFileSync(file, "utf8");
          return splitFrontmatter(text, file);
        },
        agents,
        claimed,
        scope?.id,
        [...registry.teamFields.values()],
      );
      for (const m of team.members) claimed.set(m, team.id);
      load.teams.push(team);
    } catch (err) {
      const error =
        err instanceof AgentConfigError
          ? err
          : new AgentConfigError(file, null, (err as Error).message);
      load.errors.push(error);
      load.broken ??= [];
      load.broken.push({
        error,
        named: namedInBrokenTeam(text, agents, scope?.id),
        open: frontmatterOpen(text),
      });
    }
  }
  return load;
}

/** The teams of the project that owns `agentsDir`, as the address rules read them. */
export function teamSource(agentsDir: string): TeamSource {
  return {
    teamsDir: teamsDirFor(agentsDir),
    teams: () => loadTeams(agentsDir),
  };
}

/** A member's `description` from its `agent.md`; none when missing or broken. */
function describeFromFile(
  agentsDir: string,
  id: AgentId,
  scope?: PluginScope,
): string | undefined {
  const file = join(agentDirOf(agentsDir, id, scope), "agent.md");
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
  scope?: PluginScope,
):
  | {
      team: TeamId;
      teamRole: TeamRole;
      teamContext: string;
      workflowNames: string[];
    }
  | undefined {
  const { teams } = loadTeams(agentsDir, undefined, scope);
  const role = teamRoles(teams).get(id);
  const team = teams.find((t) => t.id === role?.team);
  if (!role || !team) return undefined;
  return {
    team: role.team,
    teamRole: role.role,
    teamContext: teamContext(team, id, (m) =>
      describeFromFile(agentsDir, m, scope),
    ),
    workflowNames: team.workflowNames,
  };
}
