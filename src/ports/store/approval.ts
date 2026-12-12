// Approvals (ADR 0037): an `ask` decision becomes a pending request; the
// human approves (a one-shot grant) or rejects it.
import type { AgentId } from "../../core/domain/types.ts";
import type { Caller } from "./task.ts";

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

export type ApprovalRequest = Pick<
  Approval,
  "agent" | "thread" | "messageId" | "action" | "args" | "key" | "rule"
>;

export interface ApprovalStore {
  /** The pending request for the same agent and key, or a new one. */
  request(req: ApprovalRequest): { approval: Approval; created: boolean };
  /** pending → approved or rejected. Throws when not pending. */
  decide(id: string, approve: boolean, reason?: string, by?: Caller): Approval;
  /** The thread's pending and unused approvals → rejected; returns them. */
  dismissThread(thread: string, why: string): Approval[];
  get(id: string): Approval | null;
  pending(): Approval[];
  /** Pending, or approved and not used yet. */
  open(): Approval[];
  /** An approved, unused grant for the agent and key. */
  grantFor(agent: AgentId, key: string): Approval | null;
  /** approved → used. False when the grant was already used. */
  use(id: string): boolean;
}
