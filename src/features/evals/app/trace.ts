// `get_task_trace` (ADR 0162 §6, ADR 0168 §5): a task's input, result and tool
// calls for the evals team's error analysis. A trace that is too long keeps its
// first steps, its last ones and every denied step, with a marker for each gap,
// and `offset` reads a page of the steps from there. A task an eval run's
// holdout suite made is refused before any of it is read (ADR 0167). Reads come
// in through ports, so this holds no store.
import {
  ARGS_CAP,
  cutMiddle,
  KEEP_FIRST_STEPS,
  MAX_ITEM_CHARS,
  TEXT_CAP,
  type TrajectoryStep,
} from "../domain/judge.ts";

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
  trajectory(thread: string): TrajectoryStep[];
  /** The suite of a run, or null for an unknown run. */
  suiteOf(runId: string): string | null;
};

const EVAL_CALLER = "evals:";

/** Whether the task, or one above it, was requested by a run of the holdout suite. */
export function heldOut(src: TraceSource, id: string): boolean {
  return src.chain(id).some((t) => {
    if (!t.requestedBy.startsWith(EVAL_CALLER)) return false;
    return src.suiteOf(t.requestedBy.slice(EVAL_CALLER.length)) === "holdout";
  });
}

/** The denied steps may take this share of the size cap, so the tail keeps room. */
const DENIED_SHARE = 0.75;

const gap = (from: number, to: number): TrajectoryStep => ({
  tool: "[cut]",
  args: `[…steps ${from}-${to} cut (${to - from + 1}); read them with offset ${from}…]`,
  decision: "allow",
});

/** The steps at `kept` (sorted indexes), with a marker for each run of steps left out. */
function render(
  steps: readonly TrajectoryStep[],
  kept: readonly number[],
): TrajectoryStep[] {
  const out: TrajectoryStep[] = [];
  let next = 0;
  for (const i of kept) {
    if (i > next) out.push(gap(next, i - 1));
    out.push(steps[i] as TrajectoryStep);
    next = i + 1;
  }
  if (next < steps.length) out.push(gap(next, steps.length - 1));
  return out;
}

const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** The steps of a trace that is too long: the first ones, the denied ones, then as many of the last as fit. */
function summary(
  steps: readonly TrajectoryStep[],
  fits: (list: TrajectoryStep[], share?: number) => boolean,
): TrajectoryStep[] {
  if (fits([...steps])) return [...steps];
  const kept = new Set(range(0, KEEP_FIRST_STEPS));
  const sorted = () => [...kept].sort((a, b) => a - b);
  steps.forEach((s, i) => {
    if (s.decision !== "deny" || kept.has(i)) return;
    kept.add(i);
    if (!fits(render(steps, sorted()), DENIED_SHARE)) kept.delete(i);
  });
  let tail = 0;
  while (tail < steps.length) {
    const i = steps.length - 1 - tail;
    if (kept.has(i)) {
      tail++;
      continue;
    }
    kept.add(i);
    if (!fits(render(steps, sorted()))) {
      kept.delete(i);
      break;
    }
    tail++;
  }
  return render(steps, sorted());
}

/** A page of steps from `offset`, as many as fit; `next` is where the following page starts. */
function page(
  steps: readonly TrajectoryStep[],
  offset: number,
  fits: (list: TrajectoryStep[]) => boolean,
): { steps: TrajectoryStep[]; next?: number } {
  let end = offset + 1;
  while (end < steps.length && fits(steps.slice(offset, end + 1))) end++;
  return {
    steps: steps.slice(offset, end),
    ...(end < steps.length && { next: end }),
  };
}

/** The trace as JSON text, or `error: ...`. `offset` (from 0) reads the steps from there on. */
export function taskTrace(
  src: TraceSource,
  id: string,
  offset?: number,
): string {
  const task = src.task(id);
  if (!task) return `error: no task ${id}`;
  if (heldOut(src, id)) {
    return `error: task ${id} belongs to a held-out run: its content is not shown`;
  }
  const steps = src
    .trajectory(task.thread)
    .map((s) => ({ ...s, args: cutMiddle(s.args, ARGS_CAP) }));
  if (offset !== undefined && offset > 0 && offset >= steps.length) {
    return `error: offset ${offset} is past the last step of task ${id} (${steps.length} steps)`;
  }
  const size = (head: object, list: TrajectoryStep[]) =>
    JSON.stringify({ ...head, steps: list }).length;

  if (offset !== undefined && offset > 0) {
    const head = {
      taskId: task.id,
      agent: task.agent,
      totalSteps: steps.length,
      offset,
    };
    const read = page(
      steps,
      offset,
      (list) => size(head, list) <= MAX_ITEM_CHARS,
    );
    return JSON.stringify({ ...head, ...read });
  }
  const head = {
    taskId: task.id,
    agent: task.agent,
    input: cutMiddle(task.input, TEXT_CAP),
    result: cutMiddle(task.result ?? "", TEXT_CAP),
    totalSteps: steps.length,
  };
  const kept = summary(
    steps,
    (list, share = 1) => size(head, list) <= MAX_ITEM_CHARS * share,
  );
  return JSON.stringify({ ...head, steps: kept });
}
