// Teams: `teams/<id>/team.md` names a lead and members from `agents/`, with the
// charter as its body (ADR 0096). Parsing follows ADR 0011: hand-written checks,
// every problem an AgentConfigError. One team's error never stops another.
// The folders are read in adapters/definitions/teams.ts.
import { dirname, join } from "node:path";
import { AgentConfigError } from "./agent-config/errors.ts";
import type { FieldSpec } from "./agent-config/field-spec.ts";
import { fieldProblem } from "./agent-config/fields.ts";
import {
  type AgentNames,
  localName,
  qualified,
  qualify,
} from "./plugin-ids.ts";
import { corePluginRoot } from "./plugin-root.ts";
import type { AgentId, TeamId, TeamRole } from "./types.ts";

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
  /** `rules:` as written when the file has a non-empty one (not yet known to be a list); checked against the catalogue later (ADR 0154). */
  rules?: unknown;
  /** The values of the keys features add to `team.md`, by `specKey` (ADR 0128); unset when none is written. */
  fields?: Record<string, unknown>;
  /** The body of `team.md`: how the lead should route. */
  charter: string;
  dir: string;
};

export type TeamLoad = {
  teams: Team[];
  errors: AgentConfigError[];
  /** Each `team.md` that did not load, with the agents it names (ADR 0195). */
  broken?: BrokenTeam[];
};

export type BrokenTeam = {
  error: AgentConfigError;
  /** Empty when the file names none, so its members are unknown. */
  named: AgentId[];
  /** The frontmatter is not closed, so the file may be cut off before a name. */
  open: boolean;
};

/** The line that closes the frontmatter; -1 when it is not closed. */
function frontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== "---") return -1;
  return lines.findIndex((l, i) => i > 0 && l.trim() === "---");
}

export const frontmatterOpen = (text: string): boolean =>
  frontmatterEnd(text.split(/\r?\n/)) === -1;

/** Keys of `team.md` whose values name no member. */
const NO_MEMBERS = /^(name|description|workflows|rules)\s*:/;

/**
 * The agents a `team.md` that did not load may mean as its lead or members:
 * the words of its frontmatter (the whole file when that is not closed) that
 * are agents. Read line by line, so a file that is not YAML still names them.
 */
export function namedInBrokenTeam(
  text: string,
  agents: AgentNames,
  plugin?: string,
): AgentId[] {
  const lines = text.split(/\r?\n/);
  const end = frontmatterEnd(lines);
  const found = new Set<AgentId>();
  let skip = false;
  for (const line of end > 0 ? lines.slice(1, end) : lines) {
    // An indented line or a list item goes on with the key above it.
    if (!/^[\s-]/.test(line)) skip = NO_MEMBERS.test(line);
    if (skip) continue;
    const value = line.replace(/#.*$/, "").replace(/^\s*[\w-]+\s*:/, "");
    for (const word of value.match(/[a-z0-9_.-]+/gi) ?? []) {
      const id = agents.resolve(word.toLowerCase().replace(/\.+$/, ""));
      // A plugin's team is made of its own agents only.
      const own = plugin === undefined || localName(plugin, id) !== undefined;
      if (own && agents.has(id)) found.add(id);
    }
  }
  return [...found];
}

const KEYS = ["name", "description", "lead", "members", "workflows", "rules"];
/** A team folder: always plain; the loader adds the plugin's prefix. */
const PLAIN = /^[a-z][a-z0-9_-]*$/;
/** A lead or member as written: an agent's name, or `<plugin>.<name>`. */
const AGENT_ID = qualified("[a-z][a-z0-9_-]*");

const isEmptyList = (v: unknown): boolean => Array.isArray(v) && v.length === 0;
/** A workflow name as written in `workflows:`, or `<plugin>.<name>`. */
const WORKFLOW_REF = qualified("[a-z0-9-]+");

/** `teams/` sits next to `agents/`, like `projectPath`'s root (src/agent.ts). */
export function teamsDirFor(agentsDir: string): string {
  return join(corePluginRoot(agentsDir).definitionsDir, "teams");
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

/**
 * The team in folder `dir`. `read` gives the frontmatter and body of its
 * `team.md`; it runs after the folder name is checked.
 */
export function parseTeam(
  dir: string,
  read: () => { data: unknown; body: string },
  agents: AgentNames,
  claimed: Map<AgentId, TeamId>,
  /** The plugin the team is in: its id is `<plugin>.<folder>`. */
  plugin?: string,
  /** The keys features add to `team.md` (`Feature.teamFrontmatter`). */
  features: FieldSpec[] = [],
): Team {
  const file = join(dir, "team.md");
  const folder = dir.slice(dirname(dir).length + 1);
  const id = qualify(plugin, folder);
  const fail = (field: string | null, problem: string): never => {
    throw new AgentConfigError(file, field, problem);
  };
  if (!PLAIN.test(folder)) {
    fail(null, "folder name must be lowercase letters, digits, - or _");
  }
  const { data, body } = read();
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fail(null, "frontmatter must be a YAML mapping");
  }
  const raw = data as Record<string, unknown>;
  const allowed = [...KEYS, ...features.map((s) => s.key)];
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key))
      fail(key, `unknown key (expected ${allowed.join(", ")})`);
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
  const leadName = text("lead");
  const listed = raw.members ?? [];
  if (!Array.isArray(listed) || listed.some((m) => typeof m !== "string")) {
    fail("members", "must be a list of agent ids");
  }
  // A short name means the plugin's agent first, then core's (ADR 0154).
  const written = [leadName, ...(listed as string[]).map((m) => m.trim())];
  for (const [i, name] of written.entries()) {
    if (!AGENT_ID.test(name) || !agents.has(agents.resolve(name))) {
      fail(
        i === 0 ? "lead" : "members",
        `"${name}" is not an agent in agents/`,
      );
    }
  }
  const [lead = "", ...members] = written.map((name) => agents.resolve(name));
  // A plugin's team is made of its own agents only, never core's or another plugin's.
  if (plugin !== undefined) {
    for (const [i, id] of [lead, ...members].entries()) {
      if (localName(plugin, id) === undefined) {
        fail(
          i === 0 ? "lead" : "members",
          `"${written[i]}" is not an agent of plugin '${plugin}': a plugin's team has its own agents only`,
        );
      }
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
  const bad = workflowNames.find((w) => !WORKFLOW_REF.test(w));
  if (bad !== undefined) {
    fail("workflows", `"${bad}" must be lowercase letters, digits or -`);
  }
  // Passed on as written, even when it is not a list: the rule loader reports
  // that under the team's plugin and fails its agents closed (ADR 0154).
  const rules = raw.rules;
  const given = rules !== undefined && rules !== null && !isEmptyList(rules);
  // A feature's key; `null` leaves it unset, like in `agent.md`.
  const fields: Record<string, unknown> = {};
  for (const spec of features) {
    const value = raw[spec.key];
    if (value === undefined || value === null) continue;
    const problem = fieldProblem(spec, value);
    if (problem !== null) fail(spec.key, problem);
    fields[spec.specKey] = value;
  }
  return {
    id,
    name,
    description,
    lead,
    members: all,
    workflowNames,
    ...(given && { rules }),
    ...(Object.keys(fields).length > 0 && { fields }),
    charter: body,
    dir,
  };
}
