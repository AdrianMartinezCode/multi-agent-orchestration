import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  checkAgentConfig,
  parseAgentConfig,
} from "../../core/app/agent-config.ts";
import type { Agent, LoadedAgent } from "../../core/domain/agent.ts";
import { toolDefs } from "../../core/domain/agent-code.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import {
  RUNNER_KINDS,
  worksInFolder,
} from "../../core/domain/agent-config/runners.ts";
import { within } from "../../core/domain/plugin-code.ts";
import { type PluginScope, qualify } from "../../core/domain/plugin-ids.ts";
import type { LoadedPlugin } from "../../core/domain/plugin-manifest.ts";
import {
  agentsDirOf,
  type PluginRoot,
  type PluginRoots,
  pluginRootOfAgent,
} from "../../core/domain/plugin-root.ts";
import type { AgentId, AgentSpec } from "../../core/domain/types.ts";
import { featureContext } from "../../features/context.ts";
import { parseCapabilities } from "../capabilities/registry.ts";
import { projectPath, realPath } from "../git/workspace.ts";
import { loadAgentCode } from "./agent-code.ts";
import { agentNamesFor, scopeOf } from "./agent-names.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { defaultMemoryRoot } from "./memory-root.ts";
import { checkPluginAgent } from "./plugin-checks.ts";
import { loadPluginAgentCode } from "./plugin-snapshot.ts";
import { loadPlugins } from "./plugins.ts";
import { readSoul, readUser } from "./prompt-files.ts";
import { loadSkills } from "./skills.ts";
import { loadSubagents } from "./subagents.ts";
import { teamFields } from "./teams.ts";
import { workflowFields } from "./workflows.ts";

export type AgentOptions = {
  dir: string;
  /** Overrides the frontmatter `model`. */
  model?: string;
  /** Where notes live; `data/memory` under the process root by default (ADR 0125). */
  memoryRoot?: string;
  /** The roots of the plugin this agent belongs to; derived from `dir` (core's) when unset. */
  root?: PluginRoot;
  /** Its plugin's id and core's agents; the agent's id is then `<plugin>.<folder>` (ADR 0154). */
  plugin?: PluginScope;
  /** The registry's plugin roots, so a core agent's turn can list the plugin agents of its workspace (ADR 0164). */
  pluginRoots?: PluginRoots;
};

/**
 * `specs` without the plugin agents whose repo does not hold `workspace`
 * (ADR 0164); core's agents stay. Same test as the gate's `inside/2`: both
 * paths with symlinks followed, the workspace is the repo or below it.
 */
export function specsAt(specs: AgentSpec[], workspace: string): AgentSpec[] {
  const at = realPath(workspace);
  return specs.filter(
    (s) => !s.plugin || !s.repoDir || within(realPath(s.repoDir), at),
  );
}

/** The feature fields set to something but false, by spec key (ADR 0130). */
function setFields(fields: Record<string, unknown> = {}) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== false && v !== undefined),
  );
}

/** A plugin agent's `workspace` and `workspaces` must lie inside the manifest's, below its repo (ADR 0154). */
function checkPluginWorkspaces(
  file: string,
  config: { workspace?: string | undefined; workspaces: string[] },
  repoDir: string,
  scope: PluginScope,
): void {
  const allowed = scope.workspaces.map((w) => projectPath(repoDir, w));
  const check = (field: string, value: string) => {
    const path = projectPath(repoDir, value);
    if (!allowed.some((dir) => within(dir, path))) {
      throw new AgentConfigError(
        file,
        field,
        `'${value}' is outside the workspaces of plugin '${scope.id}' (${scope.workspaces.join(", ")})`,
      );
    }
  };
  if (config.workspace) check("workspace", config.workspace);
  for (const w of config.workspaces) check("workspaces", w);
}

/** An agent read from its folder. */
export class FsAgent implements Agent {
  readonly id: AgentId;
  readonly dir: string;
  readonly memoryRoot: string;
  private readonly modelOverride: string | undefined;
  private readonly pluginRoot: PluginRoot | undefined;
  private readonly scope: PluginScope | undefined;

  constructor(opts: AgentOptions) {
    this.dir = resolve(opts.dir);
    this.pluginRoot = opts.root;
    this.scope = opts.plugin;
    this.id = qualify(opts.plugin?.id, basename(this.dir));
    this.modelOverride = opts.model;
    this.memoryRoot = resolve(opts.memoryRoot ?? defaultMemoryRoot());
    // Only a core agent that knows the registry lists plugin agents; a plugin's own agent sees none.
    const roots = opts.pluginRoots;
    if (roots && !opts.plugin) {
      this.pluginAgentsOf = (workspace) => {
        const found = specsAt(
          loadable(
            pluginAgents(
              loadPlugins(roots).plugins,
              agentsDirOf(this.dir),
              this.memoryRoot,
            ),
          ),
          workspace,
        ).map((s) => ({ id: s.id, description: s.description ?? s.name }));
        return found.length > 0 ? found : null;
      };
    }
  }

  readonly pluginAgentsOf?: (
    workspace: string,
  ) => { id: string; description: string }[] | null;

  /** The plugin the agent is in; unset for core's agents. */
  get pluginId(): string | undefined {
    return this.scope?.id;
  }

  private get agentFile(): string {
    return join(this.dir, "agent.md");
  }

  load(): AgentSpec {
    const file = this.agentFile;
    if (!existsSync(file)) {
      throw new AgentConfigError(file, null, "not found");
    }
    const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const config = parseAgentConfig(data, file, parseCapabilities);
    if (this.modelOverride) config.model = this.modelOverride;
    const root = this.pluginRoot ?? pluginRootOfAgent(this.dir);
    const scope = this.scope;
    if (scope) {
      checkPluginWorkspaces(file, config, root.repoDir, scope);
      checkPluginAgent(this.dir, config, root, scope);
      // A plugin agent that works in a folder defaults to the plugin's repo.
      if (
        worksInFolder(RUNNER_KINDS[config.runner].route) &&
        !config.workspace &&
        config.workspaces.length === 0
      ) {
        config.workspace = ".";
      }
    }
    checkAgentConfig(config, file);
    const skills = loadSkills(this.dir, config.skillNames, scope);
    const subagentDefs = loadSubagents(this.dir, config.subagentNames);
    for (const def of subagentDefs) {
      const unknown = (def.skills ?? []).find(
        (s) => !config.skillNames.includes(s),
      );
      if (unknown) {
        throw new AgentConfigError(
          join(this.dir, "subagents", `${def.name}.md`),
          "skills",
          `'${unknown}' is not one of the agent's skills`,
        );
      }
    }
    const team = teamFields(agentsDirOf(this.dir), this.id, scope);
    const wf = workflowFields(
      root.definitionsDir,
      this.id,
      config.workflowNames,
      team && {
        id: team.team,
        role: team.teamRole,
        workflowNames: team.workflowNames,
      },
      scope,
    );
    // A short agent name in a plugin's frontmatter means its own agent, else core's.
    const names = agentNamesFor(agentsDirOf(this.dir), scope);
    const soul = readSoul(this.dir);
    const user = readUser(root.serverRoot);
    const spec: AgentSpec = {
      id: this.id,
      ...(scope && {
        plugin: scope.id,
        repoDir: root.repoDir,
        serverRoot: root.serverRoot,
      }),
      name: config.name ?? this.id,
      ...(config.description && { description: config.description }),
      route: RUNNER_KINDS[config.runner].route,
      runner: config.runner,
      ...(config.model && { model: config.model }),
      ...(config.workspace && {
        workspace: projectPath(root.repoDir, config.workspace),
      }),
      ...(config.workspaces.length > 0 && {
        workspaces: config.workspaces.map((w) => projectPath(root.repoDir, w)),
      }),
      canMessage: config.canMessage.map(names.resolve),
      ...(config.acceptsTasksFrom.length > 0 && {
        acceptsTasksFrom: config.acceptsTasksFrom.map(names.resolve),
      }),
      ...(config.maxBudgetUsd !== undefined && {
        maxBudgetUsd: config.maxBudgetUsd,
      }),
      ...(config.maxConcurrentTasks !== undefined && {
        maxConcurrentTasks: config.maxConcurrentTasks,
      }),
      bash: config.bash,
      web: config.web,
      ...(config.managesTasks && { managesTasks: true }),
      ...(config.worktree === false && { worktree: false }),
      ...setFields(config.fields),
      ...(config.kind === "instantiated" && { kind: config.kind }),
      ...(config.subagents && { subagents: true }),
      ...(subagentDefs.length > 0 && { subagentDefs }),
      ...(skills.length > 0 && { skills }),
      ...(config.effort && { effort: config.effort }),
      ...(config.fallbackModels && { fallbackModels: config.fallbackModels }),
      ...(config.tags.length > 0 && { tags: config.tags }),
      ...(config.capabilities.length > 0 && {
        capabilities: config.capabilities,
      }),
      ...(team && {
        team: team.team,
        teamRole: team.teamRole,
        teamContext: team.teamContext,
      }),
      ...(wf.workflows.length > 0 && { workflows: wf.workflows }),
      ...(wf.workflowContext && { workflowContext: wf.workflowContext }),
      systemPrompt: body,
      ...(soul && { soul }),
      ...(user && { user }),
      featureContext: "",
      dir: this.dir,
    };
    // No turn yet: role notes only; a turn adds its project's with withTurnContext (ADR 0132).
    spec.featureContext = featureContext(spec, {
      memoryRoot: this.memoryRoot,
      store: null,
      thread: null,
      pluginAgentsOf: () => null,
    });
    return spec;
  }

  async loadWithCode(): Promise<LoadedAgent> {
    const spec = this.load();
    // A plugin's code loads from a copy of its trusted code, under the import guard (ADR 0154).
    const code =
      this.scope && existsSync(join(this.dir, "agent.ts"))
        ? await loadPluginAgentCode(
            this.pluginRoot ?? pluginRootOfAgent(this.dir),
            this.scope.id,
            this.dir,
          )
        : await loadAgentCode(this.dir);
    const { tools } = code;
    if (tools.size === 0) return { spec, tools, code };
    return { spec: { ...spec, tools: toolDefs(tools) }, tools, code };
  }
}

/**
 * One `Agent` per subfolder of `root` that has an `agent.md`, sorted by id.
 * `pluginRoot` names the plugin the folder belongs to (core's when unset).
 */
export function loadAgents(
  root: string,
  memoryRoot?: string,
  pluginRoot?: PluginRoot,
  plugin?: PluginScope,
  pluginRoots?: PluginRoots,
): FsAgent[] {
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && existsSync(join(root, e.name, "agent.md")),
    )
    .map((e) => e.name)
    .sort()
    .map(
      (name) =>
        new FsAgent({
          dir: join(root, name),
          ...(memoryRoot && { memoryRoot }),
          ...(pluginRoot && { root: pluginRoot }),
          ...(plugin && { plugin }),
          ...(pluginRoots && { pluginRoots }),
        }),
    );
}

/** The agents of core, then of each plugin root in the list (E2 fills it from the registry). */
export function loadAllAgents(
  agentsDir: string,
  pluginRoots: PluginRoots,
  memoryRoot?: string,
): FsAgent[] {
  return [
    ...loadAgents(agentsDir, memoryRoot, undefined, undefined, pluginRoots),
    ...pluginAgents(loadPlugins(pluginRoots).plugins, agentsDir, memoryRoot),
  ];
}

/** The agents of each loaded plugin; every part of a plugin is optional, `agents/` too. */
export function pluginAgents(
  plugins: LoadedPlugin[],
  agentsDir: string,
  memoryRoot?: string,
): FsAgent[] {
  return plugins.flatMap((p) =>
    existsSync(p.agentsDir)
      ? loadAgents(p.agentsDir, memoryRoot, p.root, scopeOf(p, agentsDir))
      : [],
  );
}

function loadable(agents: FsAgent[]): AgentSpec[] {
  return agents.flatMap((agent) => {
    try {
      return [agent.load()];
    } catch {
      return [];
    }
  });
}

/** Every agent spec that loads; a broken agent.md is left out, not fatal. */
export function loadSpecs(root: string, memoryRoot?: string): AgentSpec[] {
  return loadable(loadAgents(root, memoryRoot));
}

/** `loadSpecs` over core and every plugin root. */
export function loadAllSpecs(
  agentsDir: string,
  pluginRoots: PluginRoots,
  memoryRoot?: string,
): AgentSpec[] {
  return loadable(loadAllAgents(agentsDir, pluginRoots, memoryRoot));
}
