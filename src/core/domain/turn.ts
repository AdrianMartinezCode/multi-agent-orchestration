import type { AgentId } from "./message.ts";
import type { ToolCall, ToolSpec } from "./tool.ts";

/** `cancelled`: the human stopped the thread while the turn ran (ADR 0058). */
export type TurnStatus = "done" | "released" | "failed" | "cancelled";

export type ChatMessage =
  | {
      role: "system" | "user" | "assistant";
      content: string;
      toolCalls?: ToolCall[];
    }
  | { role: "tool"; toolCallId: string; content: string };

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
