import type {
  AgentId,
  AgentKind,
  CapabilityUse,
  Effort,
  RunnerName,
} from "../types.ts";

/** The `agent.md` frontmatter keys in use (fields in `agent-config/`). Keys no runner kind reads are ignored. */
export type AgentConfig = {
  name?: string;
  /** One line on what the agent does, shown to orchestrators (ADR 0066). */
  description?: string;
  model?: string;
  /** The runner kind (ADR 0081). */
  runner: RunnerName;
  workspace?: string;
  /** Folders a task may name as its workspace (ADR 0073). */
  workspaces: string[];
  canMessage: AgentId[];
  /** Callers that may hand this agent a task; `*` for anyone (ADR 0065). */
  acceptsTasksFrom: string[];
  bash: string[];
  web: boolean;
  /** May read and cancel any task (ADR 0090). */
  managesTasks: boolean;
  /** Unset means a worktree as usual. */
  worktree?: boolean;
  /** Values of the frontmatter keys features add, by key (ADR 0128); unset until one does. */
  fields?: Record<string, unknown>;
  subagents: boolean;
  /** Named subagents in `subagents/` (ADR 0069); implies `subagents`. */
  subagentNames: string[];
  /** The agent's own skills in `skills/` (ADR 0078). */
  skillNames: string[];
  /** Workflows it may read (ADR 0108). */
  workflowNames: string[];
  kind: AgentKind;
  effort?: Effort;
  /** Models tried when `model` is unavailable (ADR 0178). */
  fallbackModels?: string[];
  /** Labels a router's rules can match on (ADR 0062). */
  tags: string[];
  /** Most one task for this agent may spend (ADR 0067). */
  maxBudgetUsd?: number;
  /** Most of its tasks working at once; more wait as submitted (ADR 0067). */
  maxConcurrentTasks?: number;
  /** Capabilities with their options (ADR 0100). */
  capabilities: CapabilityUse[];
};
