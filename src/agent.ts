import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  AgentConfigError,
  parseAgentConfig,
  splitFrontmatter,
} from "./frontmatter.ts";
import { loadSkills } from "./skill-files.ts";
import { loadSubagents } from "./subagent-files.ts";
import type { AgentId, AgentSpec } from "./types.ts";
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

  /** Reads `agent.md` and `memory/MEMORY.md` now. Throws `AgentConfigError` on a bad file. */
  load(): AgentSpec {
    const file = this.agentFile;
    if (!existsSync(file)) {
      throw new AgentConfigError(file, null, "not found");
    }
    const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const config = parseAgentConfig(data, file);
    const model = this.modelOverride ?? config.model;
    if (!model && config.route === "provider") {
      throw new AgentConfigError(file, "model", "is required");
    }
    if (config.route === "claude-code" && model?.includes(">")) {
      throw new AgentConfigError(
        file,
        "model",
        "must be one Claude model for route claude-code (chains are for provider agents)",
      );
    }
    if (config.subagentNames.length > 0 && config.runner !== "sdk") {
      throw new AgentConfigError(
        file,
        "subagents",
        "named subagents need runner: sdk",
      );
    }
    if (config.skillNames.length > 0 && config.runner !== "sdk") {
      throw new AgentConfigError(file, "skills", "skills need runner: sdk");
    }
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
    if (
      !config.workspace &&
      config.workspaces.length === 0 &&
      config.route === "claude-code"
    ) {
      throw new AgentConfigError(
        file,
        "workspace",
        "or workspaces is required for route claude-code",
      );
    }
    // Relative to the project root: the folder that holds `agents/`.
    const root = dirname(dirname(this.dir));
    return {
      id: this.id,
      name: config.name ?? this.id,
      ...(config.description && { description: config.description }),
      route: config.route,
      ...(model && { model }),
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
      ...(config.runner && { runner: config.runner }),
      ...(config.maxBudgetUsd !== undefined && {
        maxBudgetUsd: config.maxBudgetUsd,
      }),
      ...(config.maxConcurrentTasks !== undefined && {
        maxConcurrentTasks: config.maxConcurrentTasks,
      }),
      bash: config.bash,
      web: config.web,
      ...(config.kind === "instantiated" && { kind: config.kind }),
      ...(config.subagents && { subagents: true }),
      ...(subagentDefs.length > 0 && { subagentDefs }),
      ...(skills.length > 0 && { skills }),
      ...(config.effort && { effort: config.effort }),
      ...(config.tags.length > 0 && { tags: config.tags }),
      systemPrompt: body,
      memory: existsSync(this.memoryFile)
        ? readFileSync(this.memoryFile, "utf8")
        : "",
      dir: this.dir,
    };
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
