import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import type { ToolOutcome } from "../act.ts";
import { runPlanTool } from "../adaptive/plan-tools.ts";
import { runFeedbackTool } from "../features/feedback/curate.ts";
import { runMemoryTool } from "../memory/act.ts";
import { newTaskId, taskIdOf } from "../store/tasks.ts";
import { newTaskBudget, siblingSpec } from "../task-guards.ts";
import { listTasks, shownTask, subtasksOf } from "../task-views.ts";
import { replyVia } from "../tasks.ts";
import type { Action, GateResult } from "../types.ts";
import { readWorkflowTool } from "../workflow-tool.ts";
import type { ChainContext, ChainState } from "./types.ts";

/**
 * The effect of an allowed bus tool call: the `act.ts` branches, moved here
 * unchanged (ADR 0128). Features take their branches out of this file one by
 * one; phase 9 removes it.
 */
export function legacyExecute(
  action: Action,
  ctx: ChainContext,
  result: GateResult,
  state: Pick<ChainState, "team" | "facts">,
): ToolOutcome {
  const { spec, trigger } = ctx;
  const { team, facts } = state;
  const via = team ? ` (team ${team})` : "";
  ctx.effects.push({ kind: action.kind });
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
