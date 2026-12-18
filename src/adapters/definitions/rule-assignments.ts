// Reads the `rules:` of plugin.md, team.md and agent.md and generates the
// uses/1,2 file each agent and team module is consulted with (ADR 0154,
// decision 7). Only validated values reach the text (core/domain/rule-
// assignments.ts); a list with a problem gives no clauses and one error per
// problem, named by file and field. Nothing is cached: every call rereads.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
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
};

export type RuleAssignments = {
  rules: AssignedRules[];
  /** Load errors by plugin id (`core` for core's own `rules:`). */
  errors: Map<string, AgentConfigError[]>;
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
  const out: RuleAssignments = { rules: [], errors: new Map() };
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
  ): RuleAssignment[] => {
    const { assignments, errors } = parseRuleAssignments(
      raw,
      catalogue,
      file,
      { resolveAgent: source.resolveAgent },
    );
    fail(source.plugin ?? "core", errors);
    return errors.length > 0 ? [] : assignments;
  };
  const emit = (
    kind: "agent" | "team",
    id: string,
    plugin: string | undefined,
    lists: RuleAssignment[],
  ): void => {
    if (lists.length === 0) return;
    out.rules.push({
      kind,
      id,
      ...(plugin !== undefined && { plugin }),
      file: {
        name: ASSIGNED_FILE,
        text: `${lists.map(usesClause).join("\n")}\n`,
      },
    });
  };

  const core: Source = {
    agentsDir,
    ...(teamsDir && { teamsDir }),
    resolveAgent: (name) => name,
  };
  assign(core, [], checked, emit);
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
    assign(source, wide, checked, emit, scope);
  }
  return out;
}

/** One project's agents and teams: `wide` goes before each agent's own list. */
function assign(
  source: Source,
  wide: RuleAssignment[],
  checked: (raw: unknown, file: string, source: Source) => RuleAssignment[],
  emit: (
    kind: "agent" | "team",
    id: string,
    plugin: string | undefined,
    lists: RuleAssignment[],
  ) => void,
  scope?: ReturnType<typeof scopeOf>,
): void {
  const prefix = source.plugin ? `${source.plugin}.` : "";
  for (const folder of agentFolders(source.agentsDir)) {
    const file = join(source.agentsDir, folder, "agent.md");
    let own: RuleAssignment[] = [];
    try {
      const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
      const raw = (data as { rules?: unknown } | null)?.rules;
      own = checked(raw, file, source);
    } catch {
      // A broken agent.md is that agent's own error, shown where it loads.
    }
    emit("agent", `${prefix}${folder}`, source.plugin, [...wide, ...own]);
  }
  const { teams } = loadTeams(source.agentsDir, source.teamsDir, scope);
  for (const team of teams) {
    emit(
      "team",
      team.id,
      source.plugin,
      checked(team.rules, join(team.dir, "team.md"), source),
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
