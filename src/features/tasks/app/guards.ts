import type { ChainContext } from "../../../core/app/chain/types.ts";
import {
  actingWorkspace,
  pluginMarks,
  taskFacts,
  withTaskWorkspace,
} from "../../../core/app/task-guards.ts";
import { taskActionError, taskRelation } from "../../../core/app/tasks.ts";
import { resolveAction } from "../../../core/domain/address.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { TeamId } from "../../../core/domain/types.ts";
import type { GateInput } from "../../../ports/gate.ts";
import type { FeatureAction } from "../../types.ts";
import { asTask } from "./action.ts";

/**
 * A task tool's checks before the gate, in the order core ran them: `team:<id>`
 * becomes its lead (ADR 0096), then the delegation guards (ADR 0067), a read of
 * a missing task, and the workspace (ADR 0073).
 */
export function prepareTask(
  action: FeatureAction,
  ctx: ChainContext,
): { action: FeatureAction; team?: TeamId } | { error: string } {
  const { spec, trigger } = ctx;
  const store = ctx.approvals.store;
  const defs = ctx.definitions;
  const addressed = resolveAction(defs, asTask(action));
  if ("error" in addressed) return addressed;
  let ready = addressed.action;
  const team = addressed.team;
  const wrong = taskActionError(store, ready, spec.id, trigger.thread);
  if (wrong) return { error: wrong };
  if (ready.kind === "get_task" && !store.tasks.get(ready.taskId)) {
    return { error: `no task ${ready.taskId}` };
  }
  if (ready.kind === "create_task") {
    const ws = withTaskWorkspace(ctx.workspace, defs, ready);
    if ("error" in ws) return ws;
    ready = ws.action;
  }
  return {
    action: ready as unknown as FeatureAction,
    ...(team && { team }),
  };
}

/**
 * The facts the gate sees: delegation facts for a create, counting tasks this
 * turn already created as open (ADR 0067), or whose task a cancel, read or
 * reply names (ADR 0090).
 */
export function taskGateFacts(
  action: FeatureAction,
  ctx: ChainContext,
): NonNullable<GateInput["task"]> | undefined {
  const { spec, trigger } = ctx;
  const store = ctx.approvals.store;
  const task = asTask(action);
  if (task.kind === "create_task") {
    const facts = taskFacts(store, spec.id, trigger.thread);
    const pending = ctx.taskOps.filter((o) => o.op === "create");
    facts.openTasks = (facts.openTasks ?? 0) + pending.length;
    // What the turn's earlier creates hold is no longer there to hand out.
    if (facts.budgetLeft !== undefined) {
      facts.budgetLeft -= pending.reduce((n, o) => n + (o.budgetUsd ?? 0), 0);
    }
    const own = taskIdOf(trigger.thread);
    const workspace = actingWorkspace(store, trigger.thread, spec);
    const withWorkspace = workspace ? { ...facts, workspace } : facts;
    return own
      ? { ...withWorkspace, ...pluginMarks(store, own) }
      : withWorkspace;
  }
  if (
    task.kind === "cancel_task" ||
    task.kind === "get_task" ||
    task.kind === "reply_task"
  ) {
    return { relation: taskRelation(store, task.taskId, spec.id) ?? "other" };
  }
  return undefined;
}
