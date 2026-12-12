// Questions an agent asks the human (ADR 0055): pending until answered.
import type { AgentId } from "./types.ts";

export type Question = {
  /** Short id the human types: `pnpm cli answer <id> "<text>"`. */
  id: string;
  agent: AgentId;
  thread: string;
  /** The message whose turn asked. */
  messageId: string;
  question: string;
  /** Choices the agent offered; empty for a free-text question. */
  options: string[];
  /** Whether several options may be chosen. */
  multiple: boolean;
  status: "pending" | "answered";
  answer?: string;
  createdAt: string;
  answeredAt?: string;
  /** `cancel`: dismissed with its thread, without an answer (ADR 0093). */
  answeredBy?: "human" | "cancel";
};
