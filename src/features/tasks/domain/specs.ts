import type { ToolSpec } from "../../../core/domain/types.ts";

/** The six agent task tools (ADR 0065, 0090), in the order agents see them. */
export const TASK_TOOL_SPECS: ToolSpec[] = [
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
