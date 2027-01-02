import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { LoadedAgent } from "../../../core/agent/domain/model/agent-code.ts";
import { toolDefs } from "../../../core/agent/domain/model/agent-code.ts";
import {
  checkAgentConfig,
  checkSubagentSkills,
  parseAgentConfig,
} from "../../../core/agent/domain/model/agent-config.ts";
import { commonFields } from "../../../core/agent/domain/model/agent-fields.ts";
import type { AgentId } from "../../../core/agent/domain/model/agent-id.ts";
import {
  type AgentSpec,
  recommendedNames,
} from "../../../core/agent/domain/model/agent-spec.ts";
import { pluginDefaultWorkspace } from "../../../core/agent/domain/model/plugin-agent.ts";
import { RUNNER_KINDS } from "../../../core/agent/domain/model/runner-kind.ts";
import type { AgentFolderReader } from "../../../core/agent/ports/out/agent-folder.reader.ts";
import { SERVER_SENDER } from "../../../core/message/domain/model/message.ts";
import { within } from "../../../core/plugin/domain/model/plugin-code.ts";
import {
  type PluginScope,
  qualify,
} from "../../../core/plugin/domain/model/plugin-id.ts";
import {
  agentsDirOf,
  corePluginRoot,
  type PluginRoot,
  type PluginRoots,
  pluginRootOfAgent,
} from "../../../core/plugin/domain/model/plugin-root.ts";
import { AgentConfigError } from "../../../core/shared/agent-config.error.ts";
import { featureContext } from "../../../features/context.ts";
import { registry } from "../../../features/registry.ts";
import { parseCapabilities } from "../capabilities/registry.ts";
import { projectPath } from "../git/git-workspace.gateway.ts";
import { loadAgentCode } from "./agent-code.ts";
import { agentNamesFor } from "./agent-names.ts";
import { loadable, pluginAgents, specsAt } from "./agents.ts";
import { configRead } from "./config-read.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { defaultMemoryRoot } from "./memory-root.ts";
import { checkPluginAgent } from "./plugin-checks.ts";
import { loadPluginAgentCode } from "./plugin-snapshot.ts";
import { loadPlugins } from "./plugins.ts";
import { readSoul, readUser } from "./prompt-files.ts";
import { loadSkills } from "./skills.ts";
import { loadSubagents } from "./subagents.ts";
import { teamFields } from "./teams.ts";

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
 * The feature fields set to something but false, by spec key (ADR 0130). A key
 * that is true when left out keeps its `false`.
 */
function setFields(fields: Record<string, unknown> = {}) {
  const keepsFalse = new Set(
    [...registry.fields.values()]
      .filter((f) => f.trueWhenUnset)
      .map((f) => f.specKey),
  );
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, v]) => v !== undefined && (v !== false || keepsFalse.has(key)),
    ),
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
export class FsAgentFolderReader implements AgentFolderReader {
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

  /** Throws `AgentConfigError` on a broken or unreadable file. */
  load(): AgentSpec {
    return configRead(this.dir, () => this.read());
  }

  private read(): AgentSpec {
    const file = this.agentFile;
    if (!existsSync(file)) {
      throw new AgentConfigError(file, null, "not found");
    }
    // A plugin's agents are `<plugin>.<name>`, so only a bare one can clash.
    if (!this.scope && basename(this.dir) === SERVER_SENDER) {
      const why = `'${SERVER_SENDER}' names the server as a sender, not an agent`;
      throw new AgentConfigError(file, null, why);
    }
    const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const config = parseAgentConfig(
      data,
      file,
      parseCapabilities,
      registry.fields,
    );
    if (this.modelOverride) config.model = this.modelOverride;
    const root = this.pluginRoot ?? pluginRootOfAgent(this.dir);
    const scope = this.scope;
    if (scope) {
      checkPluginWorkspaces(file, config, root.repoDir, scope);
      const fields = commonFields([...registry.fields.values()]);
      checkPluginAgent(this.dir, config, root, scope, fields);
      const workspace = pluginDefaultWorkspace(config);
      if (workspace) config.workspace = workspace;
    }
    checkAgentConfig(config, file);
    const skills = loadSkills(this.dir, config.skillNames, scope);
    const subagentDefs = loadSubagents(this.dir, config.subagentNames);
    for (const def of subagentDefs) {
      const subagentFile = join(this.dir, "subagents", `${def.name}.md`);
      checkSubagentSkills(def, config.skillNames, subagentFile);
    }
    const team = teamFields(agentsDirOf(this.dir), this.id, scope);
    const workflows = recommendedNames(
      config.workflowNames,
      team?.workflowNames,
    );
    // A short agent name in a plugin's frontmatter means its own agent, else core's.
    const names = agentNamesFor(agentsDirOf(this.dir), scope);
    const soul = readSoul(this.dir);
    // A plugin's agent reads core's USER.md, not one of its own repo.
    const user = readUser(
      scope
        ? corePluginRoot(scope.coreAgentsDir).definitionsDir
        : root.definitionsDir,
    );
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
      ...(workflows.length > 0 && { workflows }),
      systemPrompt: body,
      ...(soul && { soul }),
      ...(user && { user }),
      featureContext: "",
      dir: this.dir,
    };
    // No turn yet: role notes only; a turn adds its project's with withTurnContext (ADR 0132).
    spec.featureContext = featureContext(spec, {
      memoryRoot: this.memoryRoot,
      tasks: null,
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
