import {
  PLAN_TOOL_NAMES,
  planToolSpecs,
  toPlanAction,
} from "./adaptive/plan-tools.ts";
import { registry } from "./features/registry.ts";
import type { FeatureAction } from "./features/types.ts";
import type { Action, AgentSpec, ToolCall, ToolSpec } from "./types.ts";

/** The tools every native agent has; Claude agents get them through agentbus. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "send_message",
    description:
      "Send a message to another agent, or to a team as `team:<id>` (its lead receives it). Only agents listed as reachable will receive it.",
    parameters: {
      type: "object",
      properties: {
        to: {
          type: "string",
          description: "Id of the receiving agent, or team:<id>",
        },
        body: { type: "string", description: "Message text (markdown)" },
      },
      required: ["to", "body"],
    },
  },
  {
    name: "create_task",
    description:
      "Hand another agent or a team (`team:<id>`, its lead takes it) a task. It runs in its own thread; end your turn, and its result (or a question it needs answered) arrives later as a message here.",
    parameters: {
      type: "object",
      properties: {
        agent: {
          type: "string",
          description: "Id of the agent to do it, or team:<id>",
        },
        input: {
          type: "string",
          description: "What to do, with everything it needs (markdown)",
        },
        workspace: {
          type: "string",
          description:
            "Optional: the git repo (path) a Claude agent works in, one of its allowed workspaces; its default when left out",
        },
      },
      required: ["agent", "input"],
    },
  },
  {
    name: "update_task",
    description:
      "Only while working on a task: ask its caller a question (input-required, the answer arrives as a message), or finish it now (completed or failed) with the result. A task also completes on its own with your final answer when your turn ends with nothing pending.",
    parameters: {
      type: "object",
      properties: {
        state: {
          type: "string",
          enum: ["input-required", "completed", "failed"],
        },
        message: {
          type: "string",
          description: "The question, the result, or why it failed (markdown)",
        },
      },
      required: ["state", "message"],
    },
  },
  {
    name: "reply_task",
    description:
      "Answer the question of a waiting task you created or that sits below one you created (any task with manages_tasks).",
    parameters: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        message: { type: "string", description: "The answer (markdown)" },
      },
      required: ["task_id", "message"],
    },
  },
  {
    name: "cancel_task",
    description:
      "Stop a task you created, or a task below one; every task below it stops too.",
    parameters: {
      type: "object",
      properties: { task_id: { type: "string" } },
      required: ["task_id"],
    },
  },
  {
    name: "get_task",
    description:
      "Read a task you created, or one below it: its state, result or error, cost, subtasks and last events.",
    parameters: {
      type: "object",
      properties: { task_id: { type: "string" } },
      required: ["task_id"],
    },
  },
  {
    name: "list_tasks",
    description:
      "Your tasks and every task below them, newest first; open ones unless open_only is false.",
    parameters: {
      type: "object",
      properties: {
        open_only: {
          type: "boolean",
          description: "Leave out finished tasks; true by default",
        },
        all: {
          type: "boolean",
          description:
            "Every task on the server, not only yours (needs manages_tasks)",
        },
      },
    },
  },
];

/**
 * Every tool an agent is offered besides its capabilities: the built-in ones,
 * the feature tools offered to it (ADR 0128), with the plan tools when it
 * reads an adaptive workflow (ADR 0120), and its code tools (ADR 0082).
 */
export function agentToolSpecs(spec: AgentSpec): ToolSpec[] {
  // The feature tools this agent is offered (ADR 0128).
  const offered = [...registry.tools.values()].filter(
    (t) => t.offered?.(spec) !== false,
  );
  const specOf = ({ name, description, inputSchema }: (typeof offered)[0]) => ({
    name,
    description,
    parameters: inputSchema,
  });
  // Interim until phase 7 (ADR 0135): the plan tools follow read_workflow.
  const isWorkflows = (t: (typeof offered)[0]) => t.feature === "workflows";
  return [
    ...TOOL_SPECS,
    ...offered.filter(isWorkflows).map(specOf),
    ...planToolSpecs(spec),
    ...offered.filter((t) => !isWorkflows(t)).map(specOf),
    ...modelTools(spec),
  ];
}

/** An agent's code tools as the model sees them, without `risky` (ADR 0082). */
export function modelTools(spec: AgentSpec): ToolSpec[] {
  return (spec.tools ?? []).map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));
}

const UPDATE_STATES = ["input-required", "completed", "failed"] as const;

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Turns a model tool call into an `Action`, or explains why it cannot. */
export function toAction(
  call: ToolCall,
): { action: Action | FeatureAction } | { error: string } {
  const { to, body } = call.args;
  const { agent, input, state, message, task_id: taskId } = call.args;
  const { workspace, open_only: openOnly, all } = call.args;
  switch (call.name) {
    case "send_message":
      if (!nonEmpty(to) || !nonEmpty(body)) {
        return {
          error:
            "send_message needs non-empty string arguments 'to' and 'body'",
        };
      }
      return { action: { kind: "send_message", to: to.trim(), body } };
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
    case "list_tasks":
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
    default:
      if (PLAN_TOOL_NAMES.includes(call.name)) {
        return toPlanAction(call.name, call.args);
      }
      // A feature's tool, by call name (ADR 0128).
      return (
        registry.tools.get(call.name)?.toAction(call) ?? {
          error: `unknown tool '${call.name}'`,
        }
      );
  }
}
