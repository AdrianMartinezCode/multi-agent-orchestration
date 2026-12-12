// Approvals (ADR 0037): an `ask` decision becomes a pending request; the
// human approves (a one-shot grant) or rejects it.
import type { Caller } from "./caller.ts";
import type { AgentId } from "./types.ts";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "used";

export type Approval = {
  /** Short id the human types: `pnpm cli approve <id>`. */
  id: string;
  agent: AgentId;
  thread: string;
  /** The message whose turn asked. */
  messageId: string;
  /** As in the audit table: `send_message`, `tool:Bash`, ... */
  action: string;
  args: Record<string, unknown>;
  /** Matches a retry of the same action (ADR 0037). */
  key: string;
  /** The rule that asked. */
  rule: string;
  status: ApprovalStatus;
  reason?: string;
  createdAt: string;
  decidedAt?: string;
  /** `human`, `external:<name>`, or `cancel` when dismissed (ADR 0093). */
  decidedBy?: Caller | "cancel";
};
