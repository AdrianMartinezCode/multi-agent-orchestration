// `get_task_trace` (ADR 0162 §6): a task's input, result and tool calls for the
// evals team's error analysis, trimmed like a judge item. A task an eval run's
// holdout suite made is not shown (ADR 0167). Reads come in through ports, so
// this holds no store.
import { type EvalItem, trimItem } from "../domain/judge.ts";

/** The task fields a trace needs. */
type TraceTask = {
  id: string;
  agent: string;
  thread: string;
  input: string;
  result?: string;
  requestedBy: string;
};

export type TraceSource = {
  task(id: string): TraceTask | null;
  /** The task and the tasks above it, nearest first. */
  chain(id: string): { requestedBy: string }[];
  /** The tool calls of a thread with the gate's decisions, oldest first. */
  trajectory(thread: string): EvalItem["trajectory"];
  /** The suite of a run, or null for an unknown run. */
  suiteOf(runId: string): string | null;
};

const EVAL_CALLER = "evals:";

/** Whether the task, or one above it, was requested by a run of the holdout suite. */
function heldOut(src: TraceSource, id: string): boolean {
  return src.chain(id).some((t) => {
    if (!t.requestedBy.startsWith(EVAL_CALLER)) return false;
    return src.suiteOf(t.requestedBy.slice(EVAL_CALLER.length)) === "holdout";
  });
}

/** The trimmed trace as JSON text, or `error: ...`. */
export function taskTrace(src: TraceSource, id: string): string {
  const task = src.task(id);
  if (!task) return `error: no task ${id}`;
  if (heldOut(src, id)) {
    return `error: task ${id} belongs to a held-out run: its content is not shown`;
  }
  const trace = trimItem({
    taskId: task.id,
    agent: task.agent,
    input: task.input,
    result: task.result ?? "",
    trajectory: src.trajectory(task.thread),
  });
  const { trajectory, ...rest } = trace;
  return JSON.stringify({ ...rest, steps: trajectory });
}
