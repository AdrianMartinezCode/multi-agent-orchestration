import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { runPlanTool } from "./adaptive/plan-tools.ts";
import { resolveAction } from "./address.ts";
import type { Agent } from "./agent.ts";
import type { AgentTool } from "./agent-code.ts";
import { type ApprovalDeps, settle } from "./approvals.ts";
import { runCapabilityTool } from "./capabilities/run-tool.ts";
import type { CapabilitySession } from "./capabilities/session.ts";
import { runCodeTool } from "./code-tool.ts";
import { prepareFeedbackAction, runFeedbackTool } from "./feedback/curate.ts";
import type { Gate, GateInput, ThreadContext } from "./gate.ts";
import { runMemoryTool } from "./memory/act.ts";
import type { NewQuestion } from "./store/questions.ts";
import { newTaskId, taskIdOf } from "./store/tasks.ts";
import type { AuditEntry } from "./store.ts";
import {
  newTaskBudget,
  siblingSpec,
  taskFacts,
  withTaskWorkspace,
} from "./task-guards.ts";
import { listTasks, shownTask, subtasksOf } from "./task-views.ts";
import {
  replyVia,
  type TaskOp,
  taskActionError,
  taskRelation,
} from "./tasks.ts";
import { toAction } from "./tools.ts";
import type { AgentSpec, Envelope, GateResult, ToolCall } from "./types.ts";
import { readWorkflowTool } from "./workflow-tool.ts";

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
};

export type ToolOutcome = { content: string; decision?: GateResult };

/**
 * Checks one bus tool call (`send_message`, `remember`/`recall`/`forget`, `ask_human`, the task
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
  if (ctx.capabilities?.has(call.name)) {
    return runCapabilityTool(ctx.capabilities, call, ctx);
  }
  const parsed = toAction(call);
  if ("error" in parsed) return { content: `error: ${parsed.error}` };
  const { spec, trigger, thread } = ctx;
  // `team:<id>` becomes the team's lead before any check looks at the target (ADR 0096).
  const addressed = resolveAction(dirname(spec.dir), parsed.action);
  if ("error" in addressed) return { content: `error: ${addressed.error}` };
  let { action } = addressed;
  const { team } = addressed;
  const wrong = taskActionError(
    ctx.approvals.store,
    action,
    spec.id,
    trigger.thread,
  );
  if (wrong) return { content: `error: ${wrong}` };
  if (
    action.kind === "get_task" &&
    !ctx.approvals.store.tasks.get(action.taskId)
  ) {
    return { content: `error: no task ${action.taskId}` };
  }
  // A memory note names the agent its feedback rated (ADR 0126).
  if (action.kind === "feedback" || action.kind === "amend_memory") {
    const ready = prepareFeedbackAction(
      ctx.approvals.store,
      action,
      trigger.thread,
    );
    if ("error" in ready) return { content: `error: ${ready.error}` };
    action = ready.action;
  }
  if (action.kind === "create_task") {
    const ws = withTaskWorkspace(dirname(spec.dir), action);
    if ("error" in ws) return { content: `error: ${ws.error}` };
    action = ws.action;
  }

  // Delegation guards (ADR 0067); tasks this turn already created count as open.
  // Whose task a cancel or read names, for the gate (ADR 0090).
  const facts =
    action.kind === "create_task"
      ? taskFacts(ctx.approvals.store, spec.id, trigger.thread)
      : action.kind === "cancel_task" ||
          action.kind === "get_task" ||
          action.kind === "reply_task"
        ? {
            relation:
              taskRelation(ctx.approvals.store, action.taskId, spec.id) ??
              "other",
          }
        : undefined;
  if (facts && action.kind === "create_task") {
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
    ...(team && { team }),
  };
  const via = team ? ` (team ${team})` : "";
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
      ...(team && { team }),
    });
    return {
      content: `sent to ${action.to}${via}`,
      decision: result,
    };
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
  if (
    action.kind === "remember" ||
    action.kind === "recall" ||
    action.kind === "forget"
  ) {
    // Effects outside the commit; a replayed turn finds the same text and adds nothing (ADR 0014, 0125).
    const content = runMemoryTool(action, {
      spec,
      store: ctx.approvals.store,
      thread: trigger.thread,
      tag: trigger.id,
      memoryRoot: ctx.agent.memoryRoot,
    });
    return { content, decision: result };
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
      ...(team && { team }),
      replyThread: trigger.thread,
      cause: trigger.id,
    });
    return {
      content: `created task ${id} for ${action.agent}${via}; end your turn, the result arrives as a message`,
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
    const via = replyVia(ctx.approvals.store, action.taskId, spec.id);
    ctx.taskOps.push({
      op: "reply",
      taskId: action.taskId,
      from: spec.id,
      message: action.message,
      cause: trigger.id,
      ...(via && { via }),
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
  // Reads answer at once; they change nothing (ADR 0090).
  if (action.kind === "get_task") {
    const store = ctx.approvals.store;
    const task = store.tasks.get(action.taskId);
    if (!task) return { content: `error: no task ${action.taskId}` };
    const events = store.tasks.events(task.id, 0, 100_000).slice(-10);
    const view = {
      ...shownTask(task),
      subtasks: subtasksOf(store, task.id),
      events,
    };
    return { content: JSON.stringify(view), decision: result };
  }
  if (action.kind === "list_tasks") {
    const tasks = listTasks(ctx.approvals.store, spec.id, {
      ...(action.all !== undefined && { all: action.all }),
      ...(action.open !== undefined && { open: action.open }),
    });
    return { content: JSON.stringify({ tasks }), decision: result };
  }
  if (action.kind === "read_workflow") {
    return { content: readWorkflowTool(spec, action), decision: result };
  }
  if (action.kind === "plan") {
    const content = runPlanTool(action, {
      store: ctx.approvals.store,
      spec,
      thread: trigger.thread,
    });
    return { content, decision: result };
  }
  if (action.kind === "feedback" || action.kind === "amend_memory") {
    // Written at once, like memory; a replayed note is "already saved" (ADR 0126).
    const content = runFeedbackTool(action, {
      store: ctx.approvals.store,
      agent: spec.id,
      thread: trigger.thread,
      agentsDir: dirname(spec.dir),
      memoryRoot: ctx.agent.memoryRoot,
    });
    return { content, decision: result };
  }
  // `toAction` never builds Claude Code tool actions; they only come from the hook.
  return { content: `error: unsupported action '${action.kind}'` };
}
