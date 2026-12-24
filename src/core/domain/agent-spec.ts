import type { AgentId, TeamId, TeamRole } from "./message.ts";
import type { ToolSpec } from "./tool.ts";

/** The family a runner kind belongs to (ADR 0020, 0081); a gate fact. */
export type Route = "provider" | "claude-code" | "antigravity" | "code";

/** One capability an agent uses, with its parsed options (ADR 0100). */
export type CapabilityUse = { name: string; options: unknown };

/** An agent folder read from disk, fresh on every turn. */
export type AgentSpec = {
  id: AgentId; // folder name
  /** The plugin it comes from (ADR 0154); unset for core's agents. */
  plugin?: string;
  /** The plugin's repo top (ADR 0164): set with `plugin`, the folder a task's workspace is inside to reach it. */
  repoDir?: string;
  /** The server's root (`data/`, `rules/`): set for a plugin's agents, whose folder is not below it. */
  serverRoot?: string;
  name: string;
  /** One line on what the agent does (ADR 0066). */
  description?: string;
  route: Route;
  /**
   * A model, chain or router from config/models.json, or an inline chain `a > b`
   * (provider, ADR 0062); or a `claude --model` value (claude-code).
   */
  model?: string;
  /** Labels a router's rules can match on (ADR 0062). */
  tags?: string[];
  /** Absolute path of the git repo a claude-code agent works on. */
  workspace?: string;
  /** Absolute folders a task may name as its workspace (ADR 0073). */
  workspaces?: string[];
  canMessage: AgentId[];
  /** Callers that may hand this agent a task; `*` for anyone (ADR 0065). Unset: none. */
  acceptsTasksFrom?: string[];
  /** The runner kind (ADR 0081); `route` is the one it belongs to. */
  runner: RunnerName;
  /** Most one task for this agent may spend, in USD (ADR 0067). */
  maxBudgetUsd?: number;
  /** Most of its tasks working at once (ADR 0067). */
  maxConcurrentTasks?: number;
  /** Bash command prefixes the gate allows (claude-code agents). */
  bash: string[];
  /** Whether the gate allows WebSearch and WebFetch (claude-code agents, ADR 0030). */
  web: boolean;
  /** May read and cancel any task, not only its own (ADR 0090). */
  managesTasks?: boolean;
  /** `false`: its turns run in the repo itself, with no worktree (an agent that writes nothing). */
  worktree?: false;
  /** Unset means static (ADR 0049). */
  kind?: AgentKind;
  /** Whether the gate allows Claude's subagent tool (claude-code agents, ADR 0048). */
  subagents?: boolean;
  /** The agent's own subagents; only these types are allowed (ADR 0069). */
  subagentDefs?: SubagentDef[];
  /** The agent's own skills in `skills/<name>/SKILL.md` (ADR 0078). */
  skills?: SkillDef[];
  /** `claude --effort` (claude-code agents, ADR 0047); unset uses the CLI default. */
  effort?: Effort;
  /** Models tried in order when `model` is overloaded or unavailable (Claude agents, ADR 0178). */
  fallbackModels?: string[];
  /** Tools from the agent's `agent.ts`, when loaded with its code (ADR 0082). */
  tools?: CodeToolDef[];
  /** Capabilities it opted into, with their options (ADR 0100). */
  capabilities?: CapabilityUse[];
  /** The team it belongs to, from `teams/<id>/team.md` (ADR 0096). */
  team?: TeamId;
  /** Its role in that team (ADR 0096). */
  teamRole?: TeamRole;
  /** The team block for the system message, built by Agent.load (ADR 0096). */
  teamContext?: string;
  /** Workflows it may read, resolved at load (ADR 0108). */
  workflows?: WorkflowDef[];
  /** The `## Workflows` block for the system message, built by Agent.load (ADR 0108). */
  workflowContext?: string;
  systemPrompt: string; // body of agent.md
  /** The agent's own `SOUL.md`, comments stripped (ADR 0097); absent when empty. */
  soul?: string;
  /** The project's `user/USER.md`, comments stripped and capped (ADR 0097); absent when empty. */
  user?: string;
  /** The features' context sections, headings included; "" when none (ADR 0132). */
  featureContext: string;
  dir: string;
};

/** A subagent the agent owns, from `subagents/<name>.md` (ADR 0069). */
export type SubagentDef = {
  name: string;
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
  maxTurns?: number;
  effort?: Effort;
  /** The agent's skills preloaded into this subagent (ADR 0078). */
  skills?: string[];
};

/** A tool an agent's `agent.ts` defines, without its code (ADR 0082). */
export type CodeToolDef = ToolSpec & {
  /** Asks in a tainted thread, like Bash and edits (ADR 0039). */
  risky?: boolean;
};

/** A skill the agent owns, from `skills/<name>/SKILL.md` (ADR 0078), or a shared one (ADR 0127). */
export type SkillDef = {
  /** As listed in `skills:`: `<name>`, `shared:<name>`, or `shared:<plugin>.<name>` (ADR 0154). */
  name: string;
  description: string;
  /** A shared skill, loaded from the plugin `<root>/shared` (ADR 0127). */
  shared?: true;
  /** The `shared/` folder it is in, set for a plugin agent's shared skills; core's agents use their own root's. */
  sharedDir?: string;
};

/** A workflow an agent may read: where it lives and what it is (ADR 0108). */
export type WorkflowDef = {
  name: string;
  description: string;
  /** Absolute folder of the workflow. */
  dir: string;
  owner: "agent" | "team" | "shared";
  /** Listed in the agent's prompt (its own, or its team's for the lead). */
  inPrompt: boolean;
  /** `kind:` of its `WORKFLOW.md` (ADR 0122); `adaptive` offers the plan tools (ADR 0120). */
  kind?: string;
};

/** The runner kind that runs an agent's turns (ADR 0081). */
export type RunnerName =
  | "native"
  | "claude-cli"
  | "claude-sdk"
  | "antigravity-cli"
  | "code";

/** Static: one turn at a time. Instantiated: one per thread, threads in parallel (ADR 0049). */
export type AgentKind = "static" | "instantiated";

/** Reasoning effort for Claude agents (ADR 0047). */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
