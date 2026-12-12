import type { PlValue } from "../../../core/domain/gate.ts";
import type { Action, ToolCall } from "../../../core/domain/types.ts";
import type { GateInput } from "../../../ports/gate.ts";
import type { FeatureAction } from "../../types.ts";

/** The task variants of the core `Action`; they stay core (ADR 0137). */
export type TaskAction = Extract<
  Action,
  {
    kind:
      | "create_task"
      | "update_task"
      | "reply_task"
      | "cancel_task"
      | "get_task"
      | "list_tasks";
  }
>;

const asFeature = (action: TaskAction) => action as unknown as FeatureAction;
/** A task tool's feature action as the core `Action` it is. */
export const asTask = (action: FeatureAction) =>
  action as unknown as TaskAction;

const UPDATE_STATES = ["input-required", "completed", "failed"] as const;

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Parses a task tool call, or explains why it cannot. */
function parse(call: ToolCall): { action: TaskAction } | { error: string } {
  const { agent, input, state, message, task_id: taskId } = call.args;
  const { workspace, open_only: openOnly, all } = call.args;
  switch (call.name) {
    case "create_task":
      if (!nonEmpty(agent) || !nonEmpty(input)) {
        return {
          error:
            "create_task needs non-empty string arguments 'agent' and 'input'",
        };
      }
      if (workspace !== undefined && !nonEmpty(workspace)) {
        return {
          error: "create_task's 'workspace' must be a non-empty string",
        };
      }
      return {
        action: {
          kind: "create_task",
          agent: agent.trim(),
          input,
          ...(workspace !== undefined && { workspace: workspace.trim() }),
        },
      };
    case "update_task":
      if (
        !UPDATE_STATES.includes(state as (typeof UPDATE_STATES)[number]) ||
        !nonEmpty(message)
      ) {
        return {
          error: `update_task needs 'state' (one of ${UPDATE_STATES.join(", ")}) and a non-empty 'message'`,
        };
      }
      return {
        action: {
          kind: "update_task",
          state: state as (typeof UPDATE_STATES)[number],
          message,
        },
      };
    case "reply_task":
      if (!nonEmpty(taskId) || !nonEmpty(message)) {
        return {
          error:
            "reply_task needs non-empty string arguments 'task_id' and 'message'",
        };
      }
      return { action: { kind: "reply_task", taskId: taskId.trim(), message } };
    case "cancel_task":
      if (!nonEmpty(taskId)) {
        return { error: "cancel_task needs a non-empty string 'task_id'" };
      }
      return { action: { kind: "cancel_task", taskId: taskId.trim() } };
    case "get_task":
      if (!nonEmpty(taskId)) {
        return { error: "get_task needs a non-empty string 'task_id'" };
      }
      return { action: { kind: "get_task", taskId: taskId.trim() } };
    default:
      if (
        (openOnly !== undefined && typeof openOnly !== "boolean") ||
        (all !== undefined && typeof all !== "boolean")
      ) {
        return { error: "list_tasks 'open_only' and 'all' must be booleans" };
      }
      return {
        action: {
          kind: "list_tasks",
          ...(all !== undefined && { all }),
          ...(openOnly !== undefined && { open: openOnly }),
        },
      };
  }
}

/** A task tool call as its action, cast to a feature action. */
export function toTaskAction(
  call: ToolCall,
): { action: FeatureAction } | { error: string } {
  const parsed = parse(call);
  return "error" in parsed ? parsed : { action: asFeature(parsed.action) };
}

/**
 * The gate term (ADR 0065, 0090, 0114): `[create_task, Agent, Workspace | none]`,
 * `[update_task]`, `[reply_task | cancel_task | get_task, Rel]`,
 * `[list_tasks, mine | all]`. Outside callers' task actions get it too.
 */
export function taskTerm(action: FeatureAction, input: GateInput): PlValue[] {
  const task = asTask(action);
  switch (task.kind) {
    case "create_task":
      return ["create_task", task.agent, task.workspace ?? "none"];
    case "update_task":
      return [task.kind];
    case "reply_task":
    case "cancel_task":
    case "get_task":
      return [task.kind, input.task?.relation ?? "other"];
    case "list_tasks":
      return ["list_tasks", task.all ? "all" : "mine"];
  }
}
