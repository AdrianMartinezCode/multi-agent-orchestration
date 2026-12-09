// Runs a capability tool for a native turn (ADR 0100): gated as the Claude
// tool `mcp__<capability>__<tool>`, the same action a Claude agent's call is,
// then called on the turn's server at once (not held for the commit).
import type { ActContext, ToolOutcome } from "../act.ts";
import { settle } from "../approvals.ts";
import type { GateInput } from "../gate.ts";
import type { ToolCall } from "../types.ts";
import type { CapabilitySession } from "./session.ts";

export async function runCapabilityTool(
  session: CapabilitySession,
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const { spec, trigger, thread } = ctx;
  const input: GateInput = {
    agent: spec.id,
    action: { kind: "tool", tool: call.name, input: call.args },
    spec,
    thread,
  };
  const audited = { action: `tool:${call.name}`, args: call.args };
  const { result, text } = settle(ctx.approvals, input, await ctx.gate(input), {
    ...audited,
    trigger,
  });
  ctx.audit({
    agent: spec.id,
    ...audited,
    decision: result.decision,
    rule: result.rule,
    messageId: trigger.id,
  });
  if (result.decision !== "allow") return { content: text, decision: result };
  return {
    content: await session.call(call.name, call.args),
    decision: result,
  };
}
