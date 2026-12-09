import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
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
};

/**
 * An agent is a folder. Nothing is cached: `load()` reads the files every time,
 * so edits apply on the next turn without a watcher or a restart.
 */
export class Agent {
  readonly id: AgentId;
  readonly dir: string;
  private readonly modelOverride: string | undefined;

  constructor(opts: AgentOptions) {
    this.dir = resolve(opts.dir);
    this.id = basename(this.dir);
    this.modelOverride = opts.model;
  }

  private get agentFile(): string {
    return join(this.dir, "agent.md");
  }

  private get memoryFile(): string {
    return join(this.dir, "memory", "MEMORY.md");
  }

  /** Reads `agent.md`, `SOUL.md`, `user/USER.md` and `memory/MEMORY.md` now. Throws `AgentConfigError` on a bad file. */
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
      memory: existsSync(this.memoryFile)
        ? readFileSync(this.memoryFile, "utf8")
        : "",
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

  /**
   * Appends one note to `memory/MEMORY.md`. With a `tag` (the triggering message id),
   * a note already written for that tag is skipped, so a replayed turn adds it once.
   */
  appendMemory(note: string, tag?: string): void {
    const file = this.memoryFile;
    const marker = tag ? ` <!-- msg:${tag} -->` : "";
    const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (marker && existing.includes(marker)) return;

    mkdirSync(join(this.dir, "memory"), { recursive: true });
    const line = `- ${note.replace(/\s*\n\s*/g, " ").trim()}${marker}\n`;
    const sep = existing === "" || existing.endsWith("\n") ? "" : "\n";
    appendFileSync(file, sep + line);
  }
}

/** A spec with its code tools, and the tools to run. */
export type LoadedAgent = {
  spec: AgentSpec;
  tools: Map<string, AgentTool>;
  code: AgentCode;
};

/** One `Agent` per subfolder of `root` that has an `agent.md`, sorted by id. */
export function loadAgents(root: string): Agent[] {
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && existsSync(join(root, e.name, "agent.md")),
    )
    .map((e) => e.name)
    .sort()
    .map((name) => new Agent({ dir: join(root, name) }));
}

/** Every agent spec that loads; a broken agent.md is left out, not fatal. */
export function loadSpecs(root: string): AgentSpec[] {
  return loadAgents(root).flatMap((agent) => {
    try {
      return [agent.load()];
    } catch {
      return [];
    }
  });
}
