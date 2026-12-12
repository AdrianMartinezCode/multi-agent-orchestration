// Teams: `teams/<id>/team.md` names a lead and members from `agents/`, with the
// charter as its body (ADR 0096). Parsing follows ADR 0011: hand-written checks,
// every problem an AgentConfigError. One team's error never stops another.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { AgentId, TeamId, TeamRole } from "./core/domain/types.ts";
import { AgentConfigError, splitFrontmatter } from "./frontmatter.ts";

export type Team = {
  id: TeamId;
  name: string;
  /** One line on what the team does. */
  description: string;
  lead: AgentId;
  /** Every member, the lead first. */
  members: AgentId[];
  /** Workflows readable by every member, in the lead's prompt (ADR 0108). */
  workflowNames: string[];
  /** The body of `team.md`: how the lead should route. */
  charter: string;
  dir: string;
};

export type TeamLoad = { teams: Team[]; errors: AgentConfigError[] };

const KEYS = ["name", "description", "lead", "members", "workflows"];
const PLAIN = /^[a-z][a-z0-9_-]*$/;

/** `teams/` sits next to `agents/`, like `projectPath`'s root (src/agent.ts). */
export function teamsDirFor(agentsDir: string): string {
  return join(dirname(resolve(agentsDir)), "teams");
}

/** Ids of the agent folders: subfolders with an `agent.md`, even a broken one. */
function agentIds(agentsDir: string): Set<AgentId> {
  if (!existsSync(agentsDir)) return new Set();
  return new Set(
    readdirSync(agentsDir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() && existsSync(join(agentsDir, e.name, "agent.md")),
      )
      .map((e) => e.name),
  );
}

/** Every valid team, and an error for each folder that is not (missing `teams/` = none). */
export function loadTeams(agentsDir: string, teamsDir?: string): TeamLoad {
  const root = teamsDir ?? teamsDirFor(agentsDir);
  const load: TeamLoad = { teams: [], errors: [] };
  if (!existsSync(root)) return load;
  const agents = agentIds(agentsDir);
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
    try {
      const team = parseTeam(join(root, folder), agents, claimed);
      for (const m of team.members) claimed.set(m, team.id);
      load.teams.push(team);
    } catch (err) {
      load.errors.push(
        err instanceof AgentConfigError
          ? err
          : new AgentConfigError(
              join(root, folder, "team.md"),
              null,
              (err as Error).message,
            ),
      );
    }
  }
  return load;
}

/** Each agent's team and role. */
export function teamRoles(
  teams: Team[],
): Map<AgentId, { team: TeamId; role: TeamRole }> {
  const roles = new Map<AgentId, { team: TeamId; role: TeamRole }>();
  for (const t of teams) {
    for (const m of t.members) {
      roles.set(m, { team: t.id, role: m === t.lead ? "lead" : "member" });
    }
  }
  return roles;
}

function parseTeam(
  dir: string,
  agents: Set<AgentId>,
  claimed: Map<AgentId, TeamId>,
): Team {
  const file = join(dir, "team.md");
  const id = dir.slice(dirname(dir).length + 1);
  const fail = (field: string | null, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
  if (!PLAIN.test(id)) {
    fail(null, "folder name must be lowercase letters, digits, - or _");
  }
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fail(null, "frontmatter must be a YAML mapping");
  }
  const raw = data as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key))
      fail(key, `unknown key (expected ${KEYS.join(", ")})`);
  }
  const text = (field: string): string => {
    const v = raw[field];
    if (typeof v !== "string" || v.trim() === "") {
      fail(field, "must be a non-empty string");
    }
    return (v as string).trim();
  };
  const name = text("name");
  const description = text("description");
  if (description.includes("\n")) fail("description", "must be one line");
  const lead = text("lead");
  const listed = raw.members ?? [];
  if (!Array.isArray(listed) || listed.some((m) => typeof m !== "string")) {
    fail("members", "must be a list of agent ids");
  }
  const members = (listed as string[]).map((m) => m.trim());
  for (const [field, agent] of [
    ["lead", lead],
    ...members.map((m) => ["members", m] as const),
  ] as const) {
    if (!PLAIN.test(agent) || !agents.has(agent)) {
      fail(field, `"${agent}" is not an agent in agents/`);
    }
  }
  const dup = members.find((m, i) => members.indexOf(m) !== i);
  if (dup) fail("members", `"${dup}" is listed twice`);
  const all = [lead, ...members.filter((m) => m !== lead)];
  for (const agent of all) {
    const other = claimed.get(agent);
    if (other) {
      fail(
        agent === lead ? "lead" : "members",
        `"${agent}" is already in team ${other}`,
      );
    }
  }
  const wf = raw.workflows ?? [];
  if (!Array.isArray(wf) || wf.some((w) => typeof w !== "string")) {
    fail("workflows", "must be a list of workflow names");
  }
  const workflowNames = (wf as string[]).map((w) => w.trim());
  const bad = workflowNames.find((w) => !/^[a-z0-9-]+$/.test(w));
  if (bad !== undefined) {
    fail("workflows", `"${bad}" must be lowercase letters, digits or -`);
  }
  return {
    id,
    name,
    description,
    lead,
    members: all,
    workflowNames,
    charter: body,
    dir,
  };
}
