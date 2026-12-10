import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  type AgentCode,
  type AgentTool,
  loadAgentCode,
  toolDefs,
} from "./agent-code.ts";
import { RUNNER_KINDS } from "./agent-config/runners.ts";
import {
  AgentConfigError,
  checkAgentConfig,
  parseAgentConfig,
  splitFrontmatter,
} from "./frontmatter.ts";
import { defaultMemoryRoot, memoryDir } from "./memory/names.ts";
import { renderMemory } from "./memory/render.ts";
import { readSoul, readUser } from "./prompt-files.ts";
import { loadSkills } from "./skill-files.ts";
import { loadSubagents } from "./subagent-files.ts";
import { teamFields } from "./team-context.ts";
import type { AgentId, AgentSpec } from "./types.ts";
import { workflowFields } from "./workflow-resolve.ts";
import { projectPath } from "./workspace.ts";

export type AgentOptions = {
  dir: string;
  /** Overrides the frontmatter `model`. */
  model?: string;
  /** Where notes live; `data/memory` under the process root by default (ADR 0125). */
  memoryRoot?: string;
};

/** The feature keys set to something but false; no `fields` key when none (ADR 0128). */
function setFields(fields: Record<string, unknown> = {}) {
  const set = Object.entries(fields).filter(
    ([, v]) => v !== false && v !== undefined,
  );
  return set.length > 0 ? { fields: Object.fromEntries(set) } : {};
}

/**
 * An agent is a folder. Nothing is cached: `load()` reads the files every time,
 * so edits apply on the next turn without a watcher or a restart.
 */
export class Agent {
  readonly id: AgentId;
  readonly dir: string;
  /** Where agents' notes live (ADR 0125). */
  readonly memoryRoot: string;
  private readonly modelOverride: string | undefined;

  constructor(opts: AgentOptions) {
    this.dir = resolve(opts.dir);
    this.id = basename(this.dir);
    this.modelOverride = opts.model;
    this.memoryRoot = resolve(opts.memoryRoot ?? defaultMemoryRoot());
  }

  private get agentFile(): string {
    return join(this.dir, "agent.md");
  }

  /** Reads `agent.md`, `SOUL.md`, `user/USER.md` and the role memory now. Throws `AgentConfigError` on a bad file. */
  load(): AgentSpec {
    const file = this.agentFile;
    if (!existsSync(file)) {
      throw new AgentConfigError(file, null, "not found");
    }
    const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const config = parseAgentConfig(data, file);
    if (this.modelOverride) config.model = this.modelOverride;
    checkAgentConfig(config, file);
    const skills = loadSkills(this.dir, config.skillNames);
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
    // Relative to the project root: the folder that holds `agents/`.
    const root = dirname(dirname(this.dir));
    const team = teamFields(dirname(this.dir), this.id);
    const wf = workflowFields(
      root,
      this.id,
      config.workflowNames,
      team && {
        id: team.team,
        role: team.teamRole,
        workflowNames: team.workflowNames,
      },
    );
    const soul = readSoul(this.dir);
    const user = readUser(root);
    return {
      id: this.id,
      name: config.name ?? this.id,
      ...(config.description && { description: config.description }),
      route: RUNNER_KINDS[config.runner].route,
      runner: config.runner,
      ...(config.model && { model: config.model }),
      ...(config.workspace && {
        workspace: projectPath(root, config.workspace),
      }),
      ...(config.workspaces.length > 0 && {
        workspaces: config.workspaces.map((w) => projectPath(root, w)),
      }),
      canMessage: config.canMessage,
      ...(config.acceptsTasksFrom.length > 0 && {
        acceptsTasksFrom: config.acceptsTasksFrom,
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
      ...setFields(config.fields),
      ...(config.kind === "instantiated" && { kind: config.kind }),
      ...(config.subagents && { subagents: true }),
      ...(subagentDefs.length > 0 && { subagentDefs }),
      ...(skills.length > 0 && { skills }),
      ...(config.effort && { effort: config.effort }),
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
      // Role notes only; a turn adds its project's with withProjectMemory (ADR 0125).
      memory: renderMemory(memoryDir(this.memoryRoot, this.id), this.dir, null),
      dir: this.dir,
    };
  }

  /**
   * `load()` plus `agent.ts` (ADR 0082, 0084), also read fresh. Throws
   * `AgentConfigError` on a bad `agent.md` or `agent.ts`.
   */
  async loadWithCode(): Promise<LoadedAgent> {
    const spec = this.load();
    const code = await loadAgentCode(this.dir);
    const { tools } = code;
    if (tools.size === 0) return { spec, tools, code };
    return { spec: { ...spec, tools: toolDefs(tools) }, tools, code };
  }
}

/** A spec with its code tools, and the tools to run. */
export type LoadedAgent = {
  spec: AgentSpec;
  tools: Map<string, AgentTool>;
  code: AgentCode;
};

/** One `Agent` per subfolder of `root` that has an `agent.md`, sorted by id. */
export function loadAgents(root: string, memoryRoot?: string): Agent[] {
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && existsSync(join(root, e.name, "agent.md")),
    )
    .map((e) => e.name)
    .sort()
    .map(
      (name) =>
        new Agent({ dir: join(root, name), ...(memoryRoot && { memoryRoot }) }),
    );
}

/** Every agent spec that loads; a broken agent.md is left out, not fatal. */
export function loadSpecs(root: string, memoryRoot?: string): AgentSpec[] {
  return loadAgents(root, memoryRoot).flatMap((agent) => {
    try {
      return [agent.load()];
    } catch {
      return [];
    }
  });
}
