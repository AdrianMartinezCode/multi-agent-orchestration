import type { GateDetail } from "../../core/domain/gate.ts";
import type { AgentId, GateDecision } from "../../core/domain/types.ts";

/**
 * One gate decision, written by the loop for every action it checks. The
 * fields of `GateDetail` ride along when the gate recorded them; the trace is
 * stored in its own table with the row (ADR 0153).
 */
export type AuditEntry = {
  agent: AgentId | "human";
  action: string; // Action["kind"]
  args: Record<string, unknown>;
  decision: GateDecision;
  rule: string;
  messageId?: string; // the message whose turn produced this action
} & Partial<GateDetail>;

export interface AuditLog {
  audit(entry: AuditEntry): void;
}
