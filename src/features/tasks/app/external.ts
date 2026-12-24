// Outside callers' task tools on `/mcp/external` (ADR 0066, 0138): each runs
// the task service as `caller`; core attaches the session's notices.
import { subscribe } from "../../../core/app/notices.ts";
import {
  featureTaskView,
  shownTask as shown,
  subtasksOf,
} from "../../../core/app/queries/task-views.ts";
import { listTeams } from "../../../core/app/queries/team-list.ts";
import {
  cancelTask,
  createTask,
  getTask,
  listAgents,
  listTasks,
  replyTask,
  TaskError,
  waitForFinal,
  watchTask,
} from "../../../core/app/task-service.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { ExternalPart, ExternalTool } from "../../types.ts";
import {
  EXTERNAL_TASK_SPECS,
  type ExternalTaskName,
} from "../domain/external-specs.ts";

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

const CALLS: Record<ExternalTaskName, ExternalTool["call"]> = {
  async list_agents(deps, caller, args) {
    const workspace =
      args.workspace === undefined
        ? undefined
        : str(args.workspace, "workspace");
    const agents = listAgents(deps, caller, {
      ...(workspace !== undefined && { workspace }),
    });
    return {
      agents,
      teams: listTeams(deps.definitions, agents, workspace !== undefined),
    };
  },
  async create_task(deps, caller, args, session) {
    const task = await createTask(deps, caller, {
      agent: str(args.agent, "agent"),
      input: str(args.input, "input"),
      ...(args.workspace !== undefined && {
        workspace: str(args.workspace, "workspace"),
      }),
    });
    // The session that asked hears what its task needs (ADR 0118).
    subscribe(deps.store, { caller, session }, `task:${task.id}`);
    const waitSeconds = num(args.wait_seconds, "wait_seconds");
    return shown(
      waitSeconds
        ? await waitForFinal(deps, caller, task.id, waitSeconds)
        : task,
    );
  },
  async list_tasks(deps, caller, args) {
    const open = args.open_only;
    if (open !== undefined && typeof open !== "boolean") {
      throw new TaskError("'open_only' must be true or false", "bad_request");
    }
    // A pending question or approval in a task's thread: the task waits on
    // the human, which its state alone does not show (ADR 0174).
    const waits = new Map<string, string[]>();
    const add = (thread: string, what: string) => {
      const id = taskIdOf(thread);
      if (id) waits.set(id, [...(waits.get(id) ?? []), what]);
    };
    for (const q of deps.store.questions.pending()) {
      add(q.thread, `question ${q.id}`);
    }
    for (const a of deps.store.approvals.pending()) {
      add(a.thread, `approval ${a.id}`);
    }
    return {
      tasks: listTasks(deps, caller, { open: open ?? true }).map((t) => {
        const w = waits.get(t.task_id);
        return w ? { ...t, waits_on_human: w } : t;
      }),
    };
  },
  async get_task(deps, caller, args) {
    const { task, events } = getTask(
      deps,
      caller,
      str(args.task_id, "task_id"),
    );
    // The question a waiting task asks is in its last state event.
    const asked = events.findLast((e) => e.type === "task.state")?.data
      .question;
    return {
      ...shown(task),
      ...(task.state === "input-required" &&
        typeof asked === "string" && { question: asked }),
      // What features show for the task (ADR 0128).
      ...featureTaskView(deps, caller, task.id),
      subtasks: subtasksOf(deps.store, task.id),
      events,
    };
  },
  async watch_task(deps, caller, args, _session, signal) {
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
  },
  async reply_task(deps, caller, args) {
    return shown(
      await replyTask(
        deps,
        caller,
        str(args.task_id, "task_id"),
        str(args.message, "message"),
      ),
    );
  },
  async cancel_task(deps, caller, args) {
    return shown(await cancelTask(deps, caller, str(args.task_id, "task_id")));
  },
};

/** The seven task tools, offered to every outside caller, in list order. */
export const TASKS_EXTERNAL: ExternalPart = {
  tools: EXTERNAL_TASK_SPECS.map((spec) => ({
    ...spec,
    call: CALLS[spec.name],
  })),
};
