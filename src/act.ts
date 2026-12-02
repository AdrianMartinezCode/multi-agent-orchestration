import { randomBytes } from "node:crypto";
import type { Agent } from "./agent.ts";
import { type ApprovalDeps, settle } from "./approvals.ts";
import type { Gate, GateInput, ThreadContext } from "./gate.ts";
import type { NewQuestion } from "./store/questions.ts";
import type { AuditEntry } from "./store.ts";
import { toAction } from "./tools.ts";
import type { AgentSpec, Envelope, GateResult, ToolCall } from "./types.ts";

/** A message a turn wants to send; enqueued only when the turn commits. */
export type Outgoing = Omit<Envelope, "id" | "createdAt">;

export type ActContext = {
  trigger: Envelope;
  spec: AgentSpec;
  agent: Agent;
  gate: Gate;
  /** The trigger's thread, for the limit rules (ADR 0035). */
  thread: ThreadContext;
  /** Where an `ask` is recorded and a grant used (ADR 0037). */
  approvals: ApprovalDeps;
  /** Native turns buffer audit rows for the commit; agentbus writes them at once. */
  audit: (entry: AuditEntry) => void;
  outgoing: Outgoing[];
  /** Questions to the human, held like `outgoing` until the turn commits (ADR 0055). */
  questions: NewQuestion[];
};

export type ToolOutcome = { content: string; decision?: GateResult };

/**
 * Checks one bus tool call (`send_message`, `remember`, `ask_human`) with the gate and applies
 * it if allowed. Shared by native turns and the agentbus MCP endpoint, so both
 * kinds of agent get the same checks, texts and guarantees.
 */
export async function runTool(
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const parsed = toAction(call);
  if ("error" in parsed) return { content: `error: ${parsed.error}` };
  const { action } = parsed;
  const { spec, trigger, thread } = ctx;

  const input: GateInput = { agent: spec.id, action, spec, thread };
  const { kind, ...args } = action;
  const { result, text } = settle(ctx.approvals, input, await ctx.gate(input), {
    action: kind,
    args,
    trigger,
  });
  ctx.audit({
    agent: spec.id,
    action: kind,
    args,
    decision: result.decision,
    rule: result.rule,
    messageId: trigger.id,
  });
  if (result.decision !== "allow") {
    return { content: text, decision: result };
  }

  if (action.kind === "send_message") {
    ctx.outgoing.push({
      thread: trigger.thread,
      from: spec.id,
      to: action.to,
      kind: "tell",
      replyTo: trigger.id,
      body: action.body,
      hops: trigger.hops + 1,
    });
    return { content: `sent to ${action.to}`, decision: result };
  }
  if (action.kind === "ask_human") {
    const id = randomBytes(4).toString("hex");
    ctx.questions.push({
      id,
      agent: spec.id,
      thread: trigger.thread,
      messageId: trigger.id,
      question: action.question,
      options: action.options,
      multiple: action.multiple,
    });
    return {
      content: `asked (question ${id}); end your turn, the answer arrives as a message`,
      decision: result,
    };
  }
  if (action.kind === "remember") {
    // The only effect outside the commit; tagged so a replayed turn writes it once (ADR 0014).
    ctx.agent.appendMemory(action.note, trigger.id);
    return { content: "saved to memory", decision: result };
  }
  // `toAction` never builds Claude Code tool actions; they only come from the hook.
  return { content: `error: unsupported action '${action.kind}'` };
}
