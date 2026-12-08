// Runs a tool from the agent's `agent.ts` (ADR 0082): gate it as
// `custom_tool`, then call its `run` at once. Unlike sends, the effect is not
// held for the commit, so a retried turn may run it again.
import type { ActContext, ToolOutcome } from "./act.ts";
import type { AgentTool } from "./agent-code.ts";
import { settle } from "./approvals.ts";
import type { GateInput } from "./gate.ts";
import type { ToolCall } from "./types.ts";

export async function runCodeTool(
  tool: AgentTool,
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const { spec, trigger, thread } = ctx;
  const input: GateInput = {
    agent: spec.id,
    action: { kind: "custom_tool", tool: tool.name, input: call.args },
    spec,
    thread,
  };
  const audited = { action: `tool:${tool.name}`, args: call.args };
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
  try {
    const value = await tool.run(call.args, {
      agent: spec.id,
      thread: trigger.thread,
      messageId: trigger.id,
      dir: spec.dir,
    });
    const content =
      typeof value === "string" ? value : (JSON.stringify(value) ?? "");
    return { content, decision: result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: `error: ${message}`, decision: result };
  }
}
