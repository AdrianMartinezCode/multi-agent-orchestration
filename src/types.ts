// Shared types for iteration 1. Types only, no logic.
// Shapes follow docs/architecture.md; later iterations extend them rather than rename.

export type AgentId = string;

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
  body: string; // markdown
  hops: number;
  createdAt: string; // ISO 8601
};

export type MessageStatus = "queued" | "claimed" | "done" | "failed";

/** Which runner runs an agent's turns (ADR 0020). */
export type Route = "provider" | "claude-code";

/** An agent folder read from disk, fresh on every turn. */
export type AgentSpec = {
  id: AgentId; // folder name
  name: string;
  route: Route;
  /** Alias from config/models.json (provider), or a `claude --model` value (claude-code). */
  model?: string;
  /** Absolute path of the git repo a claude-code agent works on. */
  workspace?: string;
  canMessage: AgentId[];
  /** Bash command prefixes the gate allows (claude-code agents). */
  bash: string[];
  /** Whether the gate allows WebSearch and WebFetch (claude-code agents, ADR 0030). */
  web: boolean;
  /** Unset means static (ADR 0049). */
  kind?: AgentKind;
  /** Whether the gate allows Claude's subagent tool (claude-code agents, ADR 0048). */
  subagents?: boolean;
  /** `claude --effort` (claude-code agents, ADR 0047); unset uses the CLI default. */
  effort?: Effort;
  systemPrompt: string; // body of agent.md
  memory: string; // contents of memory/MEMORY.md ("" if missing)
  dir: string;
};

/** Static: one turn at a time. Instantiated: one per thread, threads in parallel (ADR 0049). */
export type AgentKind = "static" | "instantiated";

/** Reasoning effort for Claude agents (ADR 0047). */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Something an agent wants to do; every action goes through the gate. */
export type Action =
  | { kind: "send_message"; to: AgentId; body: string }
  | { kind: "remember"; note: string }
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
  | { kind: "turn" };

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

export type TurnRequest = {
  model: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
};

export type Usage = { inputTokens: number; outputTokens: number };

export type TurnEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "done"; usage?: Usage };
