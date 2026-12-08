import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import type { Agent } from "./agent.ts";
import type { AgentTool } from "./agent-code.ts";
import { type ApprovalDeps, settle } from "./approvals.ts";
import { runCodeTool } from "./code-tool.ts";
import type { Gate, GateInput, ThreadContext } from "./gate.ts";
import type { NewQuestion } from "./store/questions.ts";
import { newTaskId, taskIdOf } from "./store/tasks.ts";
import type { AuditEntry } from "./store.ts";
import {
  newTaskBudget,
  siblingSpec,
  taskFacts,
  withTaskWorkspace,
} from "./task-guards.ts";
import { type TaskOp, taskActionError } from "./tasks.ts";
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
  /** Task changes, held like `outgoing` until the turn commits (ADR 0065). */
  taskOps: TaskOp[];
  /** Tools from the agent's `agent.ts` (ADR 0082). */
  tools?: Map<string, AgentTool>;
};

export type ToolOutcome = { content: string; decision?: GateResult };

/**
 * Checks one bus tool call (`send_message`, `remember`, `ask_human`, the task
 * tools, or one of the agent's code tools) with the gate and applies
 * it if allowed. Shared by native turns and the agentbus MCP endpoint, so both
 * kinds of agent get the same checks, texts and guarantees.
 */
export async function runTool(
  call: ToolCall,
  ctx: ActContext,
): Promise<ToolOutcome> {
  const code = ctx.tools?.get(call.name);
  if (code) return runCodeTool(code, call, ctx);
  const parsed = toAction(call);
  if ("error" in parsed) return { content: `error: ${parsed.error}` };
  let { action } = parsed;
  const { spec, trigger, thread } = ctx;
  const wrong = taskActionError(
    ctx.approvals.store,
    action,
    spec.id,
    trigger.thread,
  );
  if (wrong) return { content: `error: ${wrong}` };
  if (action.kind === "create_task") {
    const ws = withTaskWorkspace(dirname(spec.dir), action);
    if ("error" in ws) return { content: `error: ${ws.error}` };
    action = ws.action;
  }

  // Delegation guards (ADR 0067); tasks this turn already created count as open.
  const facts =
    action.kind === "create_task"
      ? taskFacts(ctx.approvals.store, spec.id, trigger.thread)
      : undefined;
  if (facts) {
    facts.openTasks =
      (facts.openTasks ?? 0) +
      ctx.taskOps.filter((o) => o.op === "create").length;
  }
  const input: GateInput = {
    agent: spec.id,
    action,
    spec,
    thread,
    ...(facts && { task: facts }),
  };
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
  if (action.kind === "create_task") {
    const id = newTaskId();
    const parent = taskIdOf(trigger.thread);
    const budgetUsd = newTaskBudget(
      siblingSpec(dirname(spec.dir), action.agent),
      facts ?? {},
    );
    ctx.taskOps.push({
      op: "create",
      id,
      agent: action.agent,
      input: action.input,
      requestedBy: spec.id,
      ...(parent && { parentTaskId: parent }),
      ...(budgetUsd !== undefined && { budgetUsd }),
      ...(action.workspace && { workspace: action.workspace }),
      replyThread: trigger.thread,
      cause: trigger.id,
    });
    return {
      content: `created task ${id} for ${action.agent}; end your turn, the result arrives as a message`,
      decision: result,
    };
  }
  if (action.kind === "update_task") {
    const taskId = taskIdOf(trigger.thread) as string;
    ctx.taskOps.push({
      op: "update",
      taskId,
      state: action.state,
      message: action.message,
    });
    return {
      content: `task ${taskId} becomes ${action.state} when your turn ends`,
      decision: result,
    };
  }
  if (action.kind === "reply_task") {
    ctx.taskOps.push({
      op: "reply",
      taskId: action.taskId,
      from: spec.id,
      message: action.message,
      cause: trigger.id,
    });
    return { content: `replied to task ${action.taskId}`, decision: result };
  }
  if (action.kind === "cancel_task") {
    ctx.taskOps.push({ op: "cancel", taskId: action.taskId, by: spec.id });
    return {
      content: `task ${action.taskId} is canceled when your turn ends`,
      decision: result,
    };
  }
  // `toAction` never builds Claude Code tool actions; they only come from the hook.
  return { content: `error: unsupported action '${action.kind}'` };
}
