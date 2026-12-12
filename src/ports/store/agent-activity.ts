import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type { TurnStep } from "../../core/domain/steps.ts";
import type { AgentId } from "../../core/domain/types.ts";
import type { AuditEntry } from "./audit.ts";
import type { StoredMessage } from "./queue.ts";

export type SessionInfo = {
  thread: string;
  sessionId: string;
  promptHash: string | null;
  updatedAt: string;
};

/** A committed turn with what started it and what it did. */
export type TurnDetail = {
  messageId: string;
  thread: string;
  /** Who sent the message the turn delivered. */
  from: string;
  trigger: string;
  output: string;
  at: string;
  steps: TurnStep[];
  audit: AuditEntry[];
  /** What the turn used (ADR 0053); absent for turns from before metrics were kept. */
  metrics?: TurnMetrics;
};

/** What the store knows about one agent (ADR 0045). */
export type AgentActivity = {
  sessions: SessionInfo[];
  /** Messages to the agent still queued or being worked on, oldest first. */
  pending: StoredMessage[];
  /** The agent's last turns, newest first. */
  turns: TurnDetail[];
};

export interface AgentDetailsQueries {
  /** Sessions, pending messages and recent turns of one agent (ADR 0045). */
  activity(agent: AgentId, turnLimit?: number): AgentActivity;
}
