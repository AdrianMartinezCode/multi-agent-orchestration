// The MCP server outside Claude sessions use to hand agents tasks (ADR 0066).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { giveFeedback, listFeedback } from "../features/feedback/service.ts";
import { feedbackView } from "../features/feedback/view.ts";
import { subscribe } from "../notices.ts";
import { CATEGORIES, FEEDBACK_STATUSES, RATINGS } from "../store/feedback.ts";
import type { Subscriber } from "../store/subscriptions.ts";
import type { Caller } from "../store/tasks.ts";
import { isFinal } from "../store/tasks.ts";
import {
  cancelTask,
  createTask,
  getTask,
  listAgents,
  listTasks,
  MAX_WAIT_SECONDS,
  replyTask,
  TaskError,
  type TaskServiceDeps,
  waitForFinal,
  watchTask,
} from "../task-service.ts";
import { shownTask as shown, subtasksOf } from "../task-views.ts";
import { listTeams } from "../team-list.ts";
import {
  APPROVAL_TOOLS,
  callApprovalTool,
  isApprovalTool,
  mayApprove,
} from "./external-approvals.ts";
import {
  callNoticeTool,
  isNoticeTool,
  NOTICE_TOOLS,
  noticeInstructions,
  withNotices,
} from "./external-notices.ts";

const taskId = { type: "string", description: "The id create_task returned" };
const wait = {
  type: "number",
  description: `Seconds to wait, at most ${MAX_WAIT_SECONDS}`,
};

export const EXTERNAL_TOOLS = [
  {
    name: "list_agents",
    description:
      "The agents and teams on this server, what each does, and whether it accepts tasks from you. Address a team as `team:<id>` in create_task: its lead takes the task and routes it to members.",
    inputSchema: { type: "object", properties: {} },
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
  {
    name: "give_feedback",
    description:
      "Say how the result of a finished task went (yours or one below it). A plain good rating is only recorded. Anything else is triaged by the server's feedback agent in a task you follow: it may propose a lesson for the rated agent's memory (the human approves each note) or hand a change to the system on (built, reviewed and shipped only with approval). Sending it again for the same task replaces your earlier feedback.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: taskId,
        rating: {
          type: "string",
          enum: [...RATINGS],
          description: "good, mixed or bad",
        },
        categories: {
          type: "array",
          items: { type: "string", enum: [...CATEGORIES] },
          description: "Optional labels for what went well or wrong",
        },
        comment: {
          type: "string",
          description:
            "What was good or wrong and what should change, in the user's words where you have them",
        },
        expected: {
          type: "string",
          description: "Optional: what the right result would have been",
        },
        source: {
          type: "string",
          enum: ["user", "model"],
          description:
            "user (default): the person using you judged it; model: you judged it yourself",
        },
      },
      required: ["task_id", "rating"],
    },
  },
  {
    name: "list_feedback",
    description:
      "Feedback you gave, newest first, with its status (noted, new, triaging, applied, handed-off, dismissed), what was done about it and its triage task.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "Only feedback on this task" },
        status: { type: "string", enum: [...FEEDBACK_STATUSES] },
      },
    },
  },
] as const;

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || v.trim() === "") {
    throw new TaskError(`'${name}' must be a non-empty string`, "bad_request");
  }
  return v.trim();
};

const num = (v: unknown, name: string): number | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
    throw new TaskError(`'${name}' must be a number >= 0`, "bad_request");
  }
  return v;
};

/**
 * Runs one tool for `caller` in `session` ("" without a session id); the
 * result carries the session's unseen notices (ADR 0118).
 */
export async function callExternalTool(
  deps: TaskServiceDeps,
  caller: Caller,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  session = "",
): Promise<unknown> {
  const who: Subscriber = { caller, session };
  if (isNoticeTool(name)) return callNoticeTool(deps, who, name, args);
  return withNotices(
    deps.store,
    who,
    await callTaskTool(deps, who, name, args, signal),
  );
}

async function callTaskTool(
  deps: TaskServiceDeps,
  who: Subscriber,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const caller = who.caller;
  if (isApprovalTool(name)) return callApprovalTool(deps, caller, name, args);
  switch (name) {
    case "list_agents": {
      const agents = listAgents(deps, caller);
      return { agents, teams: listTeams(deps.agentsDir, agents) };
    }
    case "list_tasks": {
      const open = args.open_only;
      if (open !== undefined && typeof open !== "boolean") {
        throw new TaskError("'open_only' must be true or false", "bad_request");
      }
      return { tasks: listTasks(deps, caller, { open: open ?? true }) };
    }
    case "create_task": {
      const task = await createTask(deps, caller, {
        agent: str(args.agent, "agent"),
        input: str(args.input, "input"),
        ...(args.workspace !== undefined && {
          workspace: str(args.workspace, "workspace"),
        }),
      });
      // The session that asked hears what its task needs (ADR 0118).
      subscribe(deps.store, who, `task:${task.id}`);
      const waitSeconds = num(args.wait_seconds, "wait_seconds");
      return shown(
        waitSeconds
          ? await waitForFinal(deps, caller, task.id, waitSeconds)
          : task,
      );
    }
    case "get_task": {
      const { task, events } = getTask(
        deps,
        caller,
        str(args.task_id, "task_id"),
      );
      // The question a waiting task asks is in its last state event.
      const asked = events.findLast((e) => e.type === "task.state")?.data
        .question;
      // A finished task shows the caller's feedback, or how to give it (ADR 0126).
      const given = deps.store.feedback.of(task.id, caller);
      return {
        ...shown(task),
        ...(task.state === "input-required" &&
          typeof asked === "string" && { question: asked }),
        ...(isFinal(task.state) &&
          (given
            ? { feedback: feedbackView(deps.store, given) }
            : {
                feedback_hint:
                  "Tell the server how this result went with give_feedback, when the user says so.",
              })),
        subtasks: subtasksOf(deps.store, task.id),
        events,
      };
    }
    case "watch_task": {
      const afterSeq = num(args.after_seq, "after_seq");
      const waitSeconds = num(args.wait_seconds, "wait_seconds");
      const { task, events, cursor } = await watchTask(
        deps,
        caller,
        str(args.task_id, "task_id"),
        {
          ...(afterSeq !== undefined && { afterSeq }),
          ...(waitSeconds !== undefined && { waitSeconds }),
          ...(signal && { signal }),
        },
      );
      return { state: task.state, events, cursor };
    }
    case "reply_task":
      return shown(
        await replyTask(
          deps,
          caller,
          str(args.task_id, "task_id"),
          str(args.message, "message"),
        ),
      );
    case "cancel_task":
      return shown(
        await cancelTask(deps, caller, str(args.task_id, "task_id")),
      );
    case "give_feedback": {
      const out = await giveFeedback(deps, caller, {
        taskId: str(args.task_id, "task_id"),
        rating: args.rating,
        categories: args.categories,
        comment: args.comment,
        expected: args.expected,
        source: args.source,
      });
      // The giver hears how its feedback is triaged (ADR 0118, 0126).
      if (out.triageTask)
        subscribe(deps.store, who, `task:${out.triageTask.id}`);
      return {
        feedback: out.feedback,
        next: out.next,
        ...(out.triageTask && { triage_task: shown(out.triageTask) }),
      };
    }
    case "list_feedback":
      return {
        feedback: listFeedback(deps.store, caller, {
          ...(args.task_id !== undefined && {
            taskId: str(args.task_id, "task_id"),
          }),
          ...(args.status !== undefined && { status: args.status }),
        }),
      };
    default:
      throw new TaskError(`unknown tool '${name}'`, "bad_request");
  }
}

function externalServer(
  deps: TaskServiceDeps,
  caller: Caller,
  session: string,
): Server {
  const server = new Server(
    { name: "agentbus", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions: noticeInstructions(session || undefined),
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...EXTERNAL_TOOLS,
      ...NOTICE_TOOLS,
      ...(mayApprove(deps.store, caller) ? APPROVAL_TOOLS : []),
    ].map((t) => ({ ...t })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    try {
      const out = await callExternalTool(
        deps,
        caller,
        req.params.name,
        req.params.arguments ?? {},
        extra.signal,
        session,
      );
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return {
        content: [{ type: "text", text: `error: ${text}` }],
        isError: true,
      };
    }
  });
  return server;
}

/**
 * Answers one MCP request for an outside caller whose token was already
 * checked, in `session` (from `x-agentbus-session`, "" without one).
 */
export async function handleExternal(
  req: Request,
  caller: Caller,
  deps: TaskServiceDeps,
  session = "",
): Promise<Response> {
  const server = externalServer(deps, caller, session);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
