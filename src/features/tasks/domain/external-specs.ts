// The task tools outside callers see on `/mcp/external` (ADR 0066), as they
// are listed: name, description and input schema (ADR 0138).
import { MAX_WAIT_SECONDS } from "../../../core/domain/task-limits.ts";

const taskId = { type: "string", description: "The id create_task returned" };
const wait = {
  type: "number",
  description: `Seconds to wait, at most ${MAX_WAIT_SECONDS}`,
};

export const EXTERNAL_TASK_SPECS = [
  {
    name: "list_agents",
    description:
      "The agents and teams on this server, what each does, and whether it accepts tasks from you. Address a team as `team:<id>` in create_task: its lead takes the task and routes it to members.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: {
          type: "string",
          description:
            "Optional: a folder (path). A plugin's agents, and their teams, whose repo does not contain it are left out",
        },
      },
    },
  },
  {
    name: "create_task",
    description:
      "Hand an agent or a team a task. It runs on the server; this returns its task_id at once (or its result, if it ends within wait_seconds). Follow it with watch_task or check it later with get_task.",
    inputSchema: {
      type: "object",
      properties: {
        agent: {
          type: "string",
          description:
            "Agent id from list_agents, or team:<id> (the team's lead takes it)",
        },
        input: {
          type: "string",
          description: "What to do, with everything it needs (markdown)",
        },
        workspace: {
          type: "string",
          description:
            "Optional: the git repo (path) a Claude agent works in; one of the workspaces list_agents shows, or inside one. Its default when left out",
        },
        wait_seconds: wait,
      },
      required: ["agent", "input"],
    },
  },
  {
    name: "list_tasks",
    description:
      "Your tasks and every task below them (the subtasks agents created for your tasks), newest first. Open ones only, unless open_only is false.",
    inputSchema: {
      type: "object",
      properties: {
        open_only: {
          type: "boolean",
          description: "Leave out finished tasks; true by default",
        },
      },
    },
  },
  {
    name: "get_task",
    description:
      "A task's state, result or error, cost, its subtasks, and its last events. Works on your tasks and any task below them.",
    inputSchema: {
      type: "object",
      properties: { task_id: taskId },
      required: ["task_id"],
    },
  },
  {
    name: "watch_task",
    description:
      "Milestones of a task after a cursor (state changes, subagents, runs), waiting up to wait_seconds for one. Pass the returned cursor as after_seq next time.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: taskId,
        after_seq: { type: "number", description: "The last cursor; 0 first" },
        wait_seconds: wait,
      },
      required: ["task_id"],
    },
  },
  {
    name: "reply_task",
    description:
      "Answer the question of a waiting task you created or that sits below one you created.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: taskId,
        message: { type: "string", description: "The answer (markdown)" },
      },
      required: ["task_id", "message"],
    },
  },
  {
    name: "cancel_task",
    description:
      "Stop a task you created, or any task below one; every task below it stops too.",
    inputSchema: {
      type: "object",
      properties: { task_id: taskId },
      required: ["task_id"],
    },
  },
] as const;

export type ExternalTaskName = (typeof EXTERNAL_TASK_SPECS)[number]["name"];
