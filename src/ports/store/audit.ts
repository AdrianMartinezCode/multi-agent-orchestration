import type { AgentId, GateDecision } from "../../core/domain/types.ts";

/** One gate decision, written by the loop for every action it checks. */
export type AuditEntry = {
  agent: AgentId | "human";
  action: string; // Action["kind"]
  args: Record<string, unknown>;
  decision: GateDecision;
  rule: string;
  messageId?: string; // the message whose turn produced this action
};

export interface AuditLog {
  audit(entry: AuditEntry): void;
}
