// The item `get_eval_item` hands the judge (ADR 0162 §5): a task, what it did
// and the rubric to apply. What reads the store and the rubric files is in
// adapters/item-tool.ts; this builds the item from what they give.
import type { EvalItem, TrajectoryStep } from "../domain/judge.ts";

/** The agent that judges; it never judges its own tasks, so no verdict is judged in a loop. */
export const JUDGE_AGENT = "eval-judge";
export const LABELLER_AGENT = "eval-labeller";

/** The task fields an item needs. */
export type ItemTask = {
  id: string;
  agent: string;
  thread: string;
  input: string;
  result?: string;
};

/** Where an item's parts come from. */
export type ItemSource = {
  task(id: string): ItemTask | null;
  /** The task's tool calls with the gate's decisions, oldest first. */
  trajectory(thread: string): TrajectoryStep[];
  rubric(name: string): EvalItem["rubric"] | null;
};

/** `"<task_id>:<rubric>"` split at the last colon, or what is wrong with it. */
export function parseItemRef(
  ref: string,
): { taskId: string; rubric: string } | { error: string } {
  const at = ref.lastIndexOf(":");
  const taskId = ref.slice(0, at).trim();
  const rubric = ref.slice(at + 1).trim();
  if (at === -1 || taskId === "" || rubric === "") {
    return { error: `item must be "<task_id>:<rubric>", got "${ref}"` };
  }
  return { taskId, rubric };
}

/** The item a judge task names, or why it cannot be read. */
export function buildItem(
  src: ItemSource,
  ref: string,
): { item: EvalItem } | { error: string } {
  const parsed = parseItemRef(ref);
  if ("error" in parsed) return parsed;
  const task = src.task(parsed.taskId);
  if (!task) return { error: `no task ${parsed.taskId}` };
  if (task.agent === JUDGE_AGENT) {
    return { error: `task ${task.id} belongs to ${JUDGE_AGENT}: not judged` };
  }
  const rubric = src.rubric(parsed.rubric);
  if (!rubric) return { error: `no rubric ${parsed.rubric}` };
  return {
    item: {
      taskId: task.id,
      agent: task.agent,
      input: task.input,
      result: task.result ?? "",
      trajectory: src.trajectory(task.thread),
      rubric,
    },
  };
}
