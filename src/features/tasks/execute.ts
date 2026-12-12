import { dirname } from "node:path";
import { fsDefinitions } from "../../adapters/definitions/definitions.ts";
import { newTaskId } from "../../adapters/sqlite/tasks.ts";
import type { ChainContext, ChainState } from "../../core/app/chain/types.ts";
import {
  listTasks,
  shownTask,
  subtasksOf,
} from "../../core/app/queries/task-views.ts";
import { newTaskBudget, siblingSpec } from "../../core/app/task-guards.ts";
import { replyVia } from "../../core/app/tasks.ts";
import { taskIdOf } from "../../core/domain/task.ts";
import type { FeatureAction } from "../types.ts";
import { asTask } from "./action.ts";

/**
 * The effect of an allowed task tool call: changes are queued as task ops the
 * turn's commit applies; reads answer at once (ADR 0065, 0090).
 */
export function executeTask(
  action: FeatureAction,
  ctx: ChainContext,
  state: Readonly<Pick<ChainState, "team" | "facts">>,
): string {
  const { spec, trigger } = ctx;
  const { team, facts } = state;
  const via = team ? ` (team ${team})` : "";
  const task = asTask(action);
  switch (task.kind) {
    case "create_task": {
      const id = newTaskId();
      const parent = taskIdOf(trigger.thread);
      const budgetUsd = newTaskBudget(
        siblingSpec(fsDefinitions(dirname(spec.dir)), task.agent),
        facts ?? {},
      );
      ctx.taskOps.push({
        op: "create",
        id,
        agent: task.agent,
        input: task.input,
        requestedBy: spec.id,
        ...(parent && { parentTaskId: parent }),
        ...(budgetUsd !== undefined && { budgetUsd }),
        ...(task.workspace && { workspace: task.workspace }),
        ...(team && { team }),
        replyThread: trigger.thread,
        cause: trigger.id,
      });
      return `created task ${id} for ${task.agent}${via}; end your turn, the result arrives as a message`;
    }
    case "update_task": {
      const taskId = taskIdOf(trigger.thread) as string;
      ctx.taskOps.push({
        op: "update",
        taskId,
        state: task.state,
        message: task.message,
      });
      return `task ${taskId} becomes ${task.state} when your turn ends`;
    }
    case "reply_task": {
      const via = replyVia(ctx.approvals.store, task.taskId, spec.id);
      ctx.taskOps.push({
        op: "reply",
        taskId: task.taskId,
        from: spec.id,
        message: task.message,
        cause: trigger.id,
        ...(via && { via }),
      });
      return `replied to task ${task.taskId}`;
    }
    case "cancel_task":
      ctx.taskOps.push({ op: "cancel", taskId: task.taskId, by: spec.id });
      return `task ${task.taskId} is canceled when your turn ends`;
    // Reads answer at once; they change nothing (ADR 0090).
    case "get_task": {
      const store = ctx.approvals.store;
      const found = store.tasks.get(task.taskId);
      // `prepare` already stopped a read of a missing task with this text.
      if (!found) return `error: no task ${task.taskId}`;
      const events = store.tasks.events(found.id, 0, 100_000).slice(-10);
      const view = {
        ...shownTask(found),
        subtasks: subtasksOf(store, found.id),
        events,
      };
      return JSON.stringify(view);
    }
    case "list_tasks": {
      const tasks = listTasks(ctx.approvals.store, spec.id, {
        ...(task.all !== undefined && { all: task.all }),
        ...(task.open !== undefined && { open: task.open }),
      });
      return JSON.stringify({ tasks });
    }
  }
}
