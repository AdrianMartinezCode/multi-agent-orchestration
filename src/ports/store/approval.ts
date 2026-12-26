// Approvals (ADR 0037): an `ask` decision becomes a pending request; the
// human approves (a one-shot grant) or rejects it.

import type { Approval, ApprovalStatus } from "../../core/domain/approval.ts";
import type { Caller } from "../../core/domain/caller.ts";
import type { AgentId } from "../../core/domain/types.ts";

export type { Approval, ApprovalStatus };

export type ApprovalRequest = Pick<
  Approval,
  "agent" | "thread" | "messageId" | "action" | "args" | "key" | "rule"
>;

export interface ApprovalStore {
  /** The thread's pending request for the same agent and key, or a new one (ADR 0191). */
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
