import type { Agent } from "./agent.ts";
import type { AgentTool } from "./agent-code.ts";
import type { ApprovalDeps } from "./approvals.ts";
import { runCapabilityTool } from "./capabilities/run-tool.ts";
import type { CapabilitySession } from "./capabilities/session.ts";
import { CORE_STEPS } from "./chain/core-steps.ts";
import { newEffectSink, runChain } from "./chain/run.ts";
import type { ChainState, EffectSink, ToolPath } from "./chain/types.ts";
import { runCodeTool } from "./code-tool.ts";
import { registry } from "./features/registry.ts";
import type { Gate, ThreadContext } from "./gate.ts";
import type { NewQuestion } from "./store/questions.ts";
import type { AuditEntry } from "./store.ts";
import type { TaskOp } from "./tasks.ts";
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
  /** Task changes, held like `outgoing` until the turn commits (ADR 0065). */
  taskOps: TaskOp[];
  /** Tools from the agent's `agent.ts` (ADR 0082). */
  tools?: Map<string, AgentTool>;
  /** The native turn's capability servers (ADR 0100). */
  capabilities?: CapabilitySession;
  /** Where the call came in; `native` when unset (ADR 0128). */
  path?: ToolPath;
  /** Records the effects the chain's execute stage performed (ADR 0128). */
  effects?: EffectSink;
};

export type ToolOutcome = { content: string; decision?: GateResult };

/**
 * Checks one bus tool call (`send_message`, `remember`/`recall`/`forget`, `ask_human`, the task
 * tools, or one of the agent's code tools) with the gate and applies
 * it if allowed. Shared by native turns and the agentbus MCP endpoint, so both
 * kinds of agent get the same checks, texts and guarantees. Bus tools run on
 * the interceptor chain (ADR 0128); code and capability tools move in phase 1b.
 */
export async function runTool(
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const code = ctx.tools?.get(call.name);
  if (code) return runCodeTool(code, call, ctx);
  if (ctx.capabilities?.has(call.name)) {
    return runCapabilityTool(ctx.capabilities, call, ctx);
  }
  const state: ChainState = {
    call,
    ctx: {
      ...ctx,
      path: ctx.path ?? "native",
      effects: ctx.effects ?? newEffectSink(),
      agentId: ctx.spec.id,
      messageId: ctx.trigger.id,
    },
  };
  await runChain([...CORE_STEPS, ...registry.interceptors], state);
  return state.outcome ?? { content: `error: unknown tool '${call.name}'` };
}
