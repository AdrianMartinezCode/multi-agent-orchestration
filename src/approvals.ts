// What callers do with a gate decision that involves approvals (ADR 0037),
// and how the human's decision reaches the agent. Shared by native turns,
// agentbus, the /gate hook, the API and the CLI.
import type { EventBus } from "./events.ts";
import { describeDecision, type GateInput } from "./gate.ts";
import { actionKey } from "./prolog/facts.ts";
import type { Approval, Store } from "./store.ts";
import type { Envelope, GateResult } from "./types.ts";

export const APPROVED_RULE = "approved/0";

export type ApprovalDeps = { store: Store; events?: EventBus };

/** The audit-style name and args of a gated action (`tool:Bash`, `send_message`). */
export type Audited = { action: string; args: Record<string, unknown> };

export type Settled = {
  /** The decision to record and act on; a lost grant turns back into `ask`. */
  result: GateResult;
  /** What the agent is told when the action does not run. */
  text: string;
};

/**
 * After the gate decided: use the grant behind an `approved/0`, or record the
 * request behind an `ask`. Synchronous, so no other call can use the same grant.
 */
export function settle(
  deps: ApprovalDeps,
  input: GateInput,
  result: GateResult,
  ctx: Audited & { trigger: Envelope },
): Settled {
  const { store } = deps;
  const key = actionKey(input);
  let current = result;
  if (current.rule === APPROVED_RULE) {
    const grant = store.approvals.grantFor(input.agent, key);
    // Another call used it between the gate's answer and now: ask again.
    if (!grant || !store.approvals.use(grant.id)) {
      current = { decision: "ask", rule: APPROVED_RULE };
    }
  }
  if (current.decision !== "ask") {
    return { result: current, text: describeDecision(current) };
  }
  const { approval, created } = store.approvals.request({
    agent: input.agent,
    thread: ctx.trigger.thread,
    messageId: ctx.trigger.id,
    action: ctx.action,
    args: ctx.args,
    key,
    rule: current.rule,
  });
  if (created) deps.events?.emit({ type: "approval_requested", approval });
  return {
    result: current,
    text: `needs approval (request ${approval.id}); end your turn, you will get a message when it is decided`,
  };
}

/** "Bash `git status`", "send_message to writer". */
export function summarize({ action, args }: Audited): string {
  if (action === "send_message") return `send_message to ${String(args.to)}`;
  const name = action.replace(/^tool:/, "");
  const subject = [
    "command",
    "file_path",
    "notebook_path",
    "url",
    "query",
  ].find((k) => typeof args[k] === "string");
  return subject ? `${name} \`${String(args[subject])}\`` : name;
}

/**
 * The human approves or rejects: the status changes and the agent gets a
 * message in the same thread, in one transaction. Throws when the approval
 * does not exist or is not pending.
 */
export function decideApproval(
  deps: ApprovalDeps,
  id: string,
  approve: boolean,
  reason?: string,
): { approval: Approval; message: Envelope } {
  const { store } = deps;
  const { approval, message } = store.transaction(() => {
    const approval = store.approvals.decide(id, approve, reason);
    const trigger = store.get(approval.messageId);
    const what = `${summarize(approval)} (request ${approval.id})`;
    const body = approve
      ? `Approved: ${what}. Retry it now.`
      : `Rejected: ${what}${reason ? `: ${reason}` : ""}. Do not retry it.`;
    const message = store.enqueue({
      thread: approval.thread,
      from: "human",
      to: approval.agent,
      kind: "reply",
      replyTo: approval.messageId,
      cause: approval.messageId,
      body,
      hops: trigger?.hops ?? 0,
    });
    return { approval, message };
  });
  deps.events?.emit({ type: "approval_decided", approval });
  deps.events?.emit({ type: "message_queued", message });
  return { approval, message };
}
