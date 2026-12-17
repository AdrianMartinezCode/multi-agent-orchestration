import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Fact, FieldSpec } from "../../types.ts";

/** `claude_memory: read` shows the human's Claude Code notes for the turn's project (ADR 0151). */
export const CLAUDE_MEMORY: FieldSpec = {
  key: "claude_memory",
  type: "string",
  specKey: "claudeMemory",
};

/** A spec with the key this feature sets. */
export type ClaudeMemorySpec = AgentSpec & { claudeMemory?: string };

/** Whether the agent has `claude_memory: read`; any other value is off. */
export const claudeMemory = (spec: AgentSpec): boolean =>
  (spec as ClaudeMemorySpec).claudeMemory === "read";

/** `claude_memory(Agent, read)` for an agent with the key set to `read`. */
export const claudeMemoryFacts = (spec: AgentSpec): Fact[] =>
  claudeMemory(spec)
    ? [{ name: "claude_memory", args: [spec.id, "read"] }]
    : [];
