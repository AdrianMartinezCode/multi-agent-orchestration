import type { AgentCode, AgentTool } from "./agent-code.ts";
import type { AgentId, AgentSpec } from "./types.ts";

/**
 * An agent is a folder. Nothing is cached: `load()` reads the files every time,
 * so edits apply on the next turn without a watcher or a restart. The
 * definitions adapter implements it (adapters/definitions/agents.ts).
 */
export interface Agent {
  readonly id: AgentId;
  readonly dir: string;
  /** Where agents' notes live (ADR 0125). */
  readonly memoryRoot: string;
  /**
   * The plugin agents a core agent's turn in `workspace` may see (ADR 0163),
   * or null; unset when the agent has no plugin registry to ask.
   */
  readonly pluginAgentsOf?: (
    workspace: string,
  ) => { id: string; description: string }[] | null;
  /** Reads `agent.md`, `SOUL.md`, `user/USER.md` and the role memory now. Throws `AgentConfigError` on a bad file. */
  load(): AgentSpec;
  /**
   * `load()` plus `agent.ts` (ADR 0082, 0084), also read fresh. Throws
   * `AgentConfigError` on a bad `agent.md` or `agent.ts`.
   */
  loadWithCode(): Promise<LoadedAgent>;
}

/** A spec with its code tools, and the tools to run. */
export type LoadedAgent = {
  spec: AgentSpec;
  tools: Map<string, AgentTool>;
  code: AgentCode;
};
