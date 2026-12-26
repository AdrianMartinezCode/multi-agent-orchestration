// Reads the `rules:` of plugin.md, team.md and agent.md and generates the
// uses/1,2 file each agent and team module is consulted with (ADR 0154,
// decision 7). Only validated values reach the text (core/domain/rule-
// assignments.ts); a list with a problem gives no clauses and one error per
// problem, named by file and field. Nothing is cached: every call rereads.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginRoot } from "../../core/domain/plugin-root.ts";
import {
  type Catalogue,
  parseRuleAssignments,
  type RuleAssignment,
  usesClause,
} from "../../core/domain/rule-assignments.ts";
import { agentNamesFor, scopeOf } from "./agent-names.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { loadPlugins } from "./plugins.ts";
import { loadTeams } from "./teams.ts";

/** The generated file's name in the module's folder. */
export const ASSIGNED_FILE = "agentbus-rules.pl";

/** What to consult into one agent's or team's module besides its own .pl files. */
export type AssignedRules = {
  kind: "agent" | "team";
  id: string;
  /** The plugin's id; none for core. */
  plugin?: string;
  file: { name: string; text: string };
  /** Where each clause of `file` (one per line, in order) was written: the plugin.md, team.md or agent.md and the line of its `rules:` entry. */
  sources: AssignedSource[];
};

/** A real file of the project and a 1-based line of it. */
export type AssignedSource = { file: string; line: number };

export type RuleAssignments = {
  rules: AssignedRules[];
  /** Load errors by plugin id (`core` for core's own `rules:`). */
  errors: Map<string, AgentConfigError[]>;
  /** The core agents and teams whose own `rules:` do not load, each with its errors; they fail closed alone. */
  failed: { kind: "agent" | "team"; id: string; errors: AgentConfigError[] }[];
};

/** `rules/lib/catalogue.json` under `rulesDir`; throws when it is missing or not a catalogue. */
export function readCatalogue(rulesDir: string): Catalogue {
  const file = join(rulesDir, "lib", "catalogue.json");
  const data: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${file}: must be a JSON object of rules`);
  }
  return data as Catalogue;
}

/** An assignment, and where its entry is written. */
type Located = { assignment: RuleAssignment; source: AssignedSource };

/**
 * The 1-based line of each of the first `count` entries of the `rules:` list
 * in a markdown file's frontmatter. A block list gives each item's line; a
 * flow list (`rules: [a, b]`), or a list the scan cannot follow, gives the
 * line of the `rules:` key for every entry; with no key, line 1.
 */
export function entryLines(text: string, count: number): number[] {
  const lines = text.split("\n");
  let end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (lines[0]?.trim() !== "---") end = -1;
  const front = end < 0 ? [] : lines.slice(0, end);
  const key = front.findIndex((l) => /^rules:/.test(l));
  if (key < 0) return Array.from({ length: count }, () => 1);
  const items: number[] = [];
  let indent = -1;
  for (let i = key + 1; i < front.length; i++) {
    const line = front[i] as string;
    const item = /^(\s*)-(\s|$)/.exec(line);
    if (!item) {
      if (/^\S/.test(line)) break;
      continue;
    }
    const at = (item[1] as string).length;
    if (indent < 0) indent = at;
    if (at === indent) items.push(i + 1);
  }
  return Array.from(
    { length: count },
    (_, i) => (items.length === count ? items[i] : undefined) ?? key + 1,
  );
}

/** Where each `rules:` list is read, and what a short agent name in it means. */
type Source = {
  plugin?: string;
  agentsDir: string;
  teamsDir?: string;
  resolveAgent: (name: string) => string;
};

/**
 * The assignments of core's agents and teams, then of each plugin's: its
 * plugin.md list goes into every one of its agents, an agent.md list into that
 * agent and a team.md list into that team.
 */
export function loadRuleAssignments(
  agentsDir: string,
  pluginRoots: readonly PluginRoot[],
  catalogue: Catalogue,
  teamsDir?: string,
): RuleAssignments {
  const out: RuleAssignments = { rules: [], errors: new Map(), failed: [] };
  const fail = (plugin: string, errors: AgentConfigError[]): void => {
    if (errors.length > 0) {
      out.errors.set(plugin, [...(out.errors.get(plugin) ?? []), ...errors]);
    }
  };
  /** The valid assignments of one list, its errors kept under `plugin`. */
  const checked = (
    raw: unknown,
    file: string,
    source: Source,
    owner?: { kind: "agent" | "team"; id: string },
  ): Located[] => {
    const { assignments, errors } = parseRuleAssignments(raw, catalogue, file, {
      resolveAgent: source.resolveAgent,
    });
    fail(source.plugin ?? "core", errors);
    // A core agent or team with a bad list fails closed on its own (a plugin's, with its plugin).
    if (errors.length > 0 && owner && source.plugin === undefined) {
      out.failed.push({ ...owner, errors });
    }
    if (errors.length > 0) return [];
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      // The file was read to get here; a line of 1 is the fallback.
    }
    const at = entryLines(text, assignments.length);
    return assignments.map((assignment, i) => ({
      assignment,
      source: { file, line: at[i] ?? 1 },
    }));
  };
  const emit = (
    kind: "agent" | "team",
    id: string,
    plugin: string | undefined,
    lists: Located[],
  ): void => {
    if (lists.length === 0) return;
    out.rules.push({
      kind,
      id,
      ...(plugin !== undefined && { plugin }),
      file: {
        name: ASSIGNED_FILE,
        text: `${lists.map((l) => usesClause(l.assignment)).join("\n")}\n`,
      },
      sources: lists.map((l) => l.source),
    });
  };

  /** Fail one agent closed for a team file that did not load (ADR 0195). */
  const hold = (id: string, error: AgentConfigError): void => {
    const held = out.failed.find((f) => f.kind === "agent" && f.id === id);
    if (held) held.errors.push(error);
    else out.failed.push({ kind: "agent", id, errors: [error] });
  };

  const core: Source = {
    agentsDir,
    ...(teamsDir && { teamsDir }),
    resolveAgent: (name) => name,
  };
  assign(core, [], checked, emit, hold);
  for (const p of loadPlugins(pluginRoots).plugins) {
    const scope = scopeOf(p, agentsDir);
    const source: Source = {
      plugin: p.manifest.id,
      agentsDir: p.agentsDir,
      resolveAgent: agentNamesFor(p.agentsDir, scope).resolve,
    };
    const wide = checked(
      p.manifest.rules,
      join(p.root.definitionsDir, "plugin.md"),
      source,
    );
    assign(source, wide, checked, emit, hold, scope);
  }
  return out;
}

/** One project's agents and teams: `wide` goes before each agent's own list. */
function assign(
  source: Source,
  wide: Located[],
  checked: (
    raw: unknown,
    file: string,
    source: Source,
    owner?: { kind: "agent" | "team"; id: string },
  ) => Located[],
  emit: (
    kind: "agent" | "team",
    id: string,
    plugin: string | undefined,
    lists: Located[],
  ) => void,
  hold: (id: string, error: AgentConfigError) => void,
  scope?: ReturnType<typeof scopeOf>,
): void {
  const prefix = source.plugin ? `${source.plugin}.` : "";
  for (const folder of agentFolders(source.agentsDir)) {
    const file = join(source.agentsDir, folder, "agent.md");
    let own: Located[] = [];
    try {
      const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
      const raw = (data as { rules?: unknown } | null)?.rules;
      own = checked(raw, file, source, {
        kind: "agent",
        id: `${prefix}${folder}`,
      });
    } catch {
      // A broken agent.md is that agent's own error, shown where it loads.
    }
    emit("agent", `${prefix}${folder}`, source.plugin, [...wide, ...own]);
  }
  const load = loadTeams(source.agentsDir, source.teamsDir, scope);
  const { teams, broken = [] } = load;
  // A file that names no agent, or is not closed, may hold any agent no loaded
  // team has.
  const inTeam = new Set(teams.flatMap((t) => t.members));
  for (const { error, named, open } of broken) {
    const teamless =
      open || named.length === 0
        ? agentFolders(source.agentsDir).map((folder) => `${prefix}${folder}`)
        : [];
    // An agent a loaded team has keeps that team's rules, so it is not held.
    for (const id of new Set([...named, ...teamless])) {
      if (!inTeam.has(id)) hold(id, error);
    }
  }
  for (const team of teams) {
    emit(
      "team",
      team.id,
      source.plugin,
      checked(team.rules, join(team.dir, "team.md"), source, {
        kind: "team",
        id: team.id,
      }),
    );
  }
}

/** The folders of `agentsDir` that hold an `agent.md`, sorted. */
function agentFolders(agentsDir: string): string[] {
  if (!existsSync(agentsDir)) return [];
  return readdirSync(agentsDir, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && existsSync(join(agentsDir, e.name, "agent.md")),
    )
    .map((e) => e.name)
    .sort();
}
