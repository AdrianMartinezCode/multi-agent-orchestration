import type { CapabilityUse } from "./capabilities/types.ts";
// Shared types for iteration 1. Types only, no logic.
// Shapes follow docs/architecture.md; later iterations extend them rather than rename.

export type AgentId = string;

/** A team's folder name under `teams/` (ADR 0096). */
export type TeamId = string;

/** A team's lead routes work to its members (ADR 0096). */
export type TeamRole = "lead" | "member";

/**
 * A message on the bus. Kept close to A2A shapes (ADR 0003).
 * Only "tell" is used in iteration 1; the full union is kept for later kinds.
 */
export type Envelope = {
  id: string;
  thread: string;
  from: AgentId | "human";
  to: AgentId; // topics (`topic:${string}`) are deferred
  kind: "tell" | "ask" | "reply" | "event" | "task";
  replyTo?: string;
  /** The message whose turn sent this one; absent for the human and outside events (ADR 0043). */
  cause?: string;
  /** The `team:<id>` it was addressed to; `to` is that team's lead (ADR 0096). */
  team?: TeamId;
  body: string; // markdown
  hops: number;
  createdAt: string; // ISO 8601
};

export type MessageStatus = "queued" | "claimed" | "done" | "failed";

/** The family a runner kind belongs to (ADR 0020, 0081); a gate fact. */
export type Route = "provider" | "claude-code" | "code";

/** An agent folder read from disk, fresh on every turn. */
export type AgentSpec = {
  id: AgentId; // folder name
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
  /** Triages feedback on task results (ADR 0126). */
  handlesFeedback?: boolean;
  /** Values of the frontmatter keys features add, by key (ADR 0128). */
  fields?: Record<string, unknown>;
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
  memory: string; // contents of memory/MEMORY.md ("" if missing)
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
  /** As listed in `skills:`: `<name>`, or `shared:<name>`. */
  name: string;
  description: string;
  /** A shared skill, loaded from the plugin `<root>/shared` (ADR 0127). */
  shared?: true;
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
export type RunnerName = "native" | "claude-cli" | "claude-sdk" | "code";

/** Static: one turn at a time. Instantiated: one per thread, threads in parallel (ADR 0049). */
export type AgentKind = "static" | "instantiated";

/** Reasoning effort for Claude agents (ADR 0047). */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Role notes hold in any project; project notes in one repo only (ADR 0125). */
export type MemoryScope = "role" | "project";

/** Something an agent wants to do; every action goes through the gate. */
export type Action =
  | { kind: "send_message"; to: AgentId; body: string }
  /** Scoped agent memory (ADR 0125). */
  | {
      kind: "remember";
      note: string;
      scope: MemoryScope;
      topic: string;
      description?: string;
      always?: boolean;
    }
  | { kind: "recall"; scope: MemoryScope; topic: string }
  | { kind: "forget"; scope: MemoryScope; topic: string; note: string }
  /** A question to the human with optional choices (ADR 0055). */
  | {
      kind: "ask_human";
      question: string;
      options: string[];
      multiple: boolean;
    }
  /** A Claude Code tool call, as its PreToolUse hook reports it (ADR 0021). */
  | { kind: "tool"; tool: string; input: Record<string, unknown> }
  /** Running a claimed message's turn; checked by the dispatcher (ADR 0035). */
  | { kind: "turn" }
  /** Handing another agent a task (ADR 0065). */
  | {
      kind: "create_task";
      agent: AgentId;
      input: string;
      /** The repo to work in, normalised to its top before the gate (ADR 0073). */
      workspace?: string;
    }
  /** The task's own agent asks its caller or finishes (ADR 0065). */
  | {
      kind: "update_task";
      state: "input-required" | "completed" | "failed";
      message: string;
    }
  /** The caller answers an `input-required` task (ADR 0065). */
  | { kind: "reply_task"; taskId: string; message: string }
  /** The caller stops a task it asked for, or one below it (ADR 0065, 0090). */
  | { kind: "cancel_task"; taskId: string }
  /** Reads a task and its subtasks (ADR 0090). */
  | { kind: "get_task"; taskId: string }
  /** Lists the caller's tasks and those below them; `all` every task (ADR 0090). */
  | { kind: "list_tasks"; all?: boolean; open?: boolean }
  /** Reads a workflow's router, or one of its files (ADR 0108). */
  | { kind: "read_workflow"; workflow: string; file?: string }
  /** Reads, sets or updates the plan of an adaptive workflow run (ADR 0120). */
  | {
      kind: "plan";
      op: "get" | "set" | "update";
      workflow: string;
      /** The run's task; the tool picks one when absent. */
      taskId?: string;
      args: Record<string, unknown>;
    }
  /** Reads or resolves feedback on task results (ADR 0126). */
  | {
      kind: "feedback";
      op: "get" | "list" | "resolve";
      args: Record<string, unknown>;
    }
  /**
   * A note for the memory of the agent whose result a feedback rated (ADR 0126);
   * `agent` is filled in from the feedback before the gate.
   */
  | {
      kind: "amend_memory";
      feedbackId: string;
      op: "remember" | "forget";
      scope: MemoryScope;
      topic: string;
      note: string;
      description?: string;
      agent?: AgentId;
    }
  /** A tool from the agent's own `agent.ts` (ADR 0082). */
  | { kind: "custom_tool"; tool: string; input: Record<string, unknown> };

export type GateDecision = "allow" | "deny" | "ask";

/** `rule` names the rule that decided, e.g. "can_message/2". */
export type GateResult = { decision: GateDecision; rule: string };

export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type ChatMessage =
  | {
      role: "system" | "user" | "assistant";
      content: string;
      toolCalls?: ToolCall[];
    }
  | { role: "tool"; toolCallId: string; content: string };

/** `parameters` is a JSON Schema object. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: object;
};

/** What a router's rules look at (ADR 0062). */
export type RouteContext = {
  agent: AgentId;
  tags: string[];
  /** The triggering message's sender. */
  from: string;
  /** The triggering message's body. */
  body: string;
};

export type TurnRequest = {
  model: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  context?: RouteContext;
};

export type Usage = { inputTokens: number; outputTokens: number };

/** The model that answered a call (ADR 0062). */
export type Served = {
  /** The model's name in `config/models.json`. */
  name: string;
  provider: string;
  /** The provider's model id. */
  model: string;
  contextWindow?: number;
};

/** One candidate a chain tried or skipped (ADR 0062). */
export type Attempt = {
  model: string;
  outcome: "ok" | "failed" | "skipped";
  /** Why it failed or was skipped: an error class, `cooling`, `limit`, `no_tools`, `context`. */
  reason?: string;
  status?: number;
  ms?: number;
  error?: string;
};

export type TurnEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  /** A router's choice for this call (ADR 0062). */
  | { type: "route"; router: string; rule: string; target: string }
  | {
      type: "done";
      usage?: Usage;
      served?: Served;
      /** Set by a chain: every candidate tried or skipped, in order. */
      attempts?: Attempt[];
      costUsd?: number;
    };
