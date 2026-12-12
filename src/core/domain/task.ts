// What a task is, apart from where it is stored (ADR 0064, 0065): its states,
// the moves between them and the `task:<id>` thread its messages run in.

/** The A2A task states, listed once; the type follows from the list. */
export const TASK_STATES = [
  "submitted",
  "working",
  "input-required",
  "completed",
  "failed",
  "canceled",
] as const;

export type TaskState = (typeof TASK_STATES)[number];

/** States a task never leaves. */
export const FINAL_STATES: readonly TaskState[] = [
  "completed",
  "failed",
  "canceled",
];

const MOVES: Record<TaskState, readonly TaskState[]> = {
  submitted: ["working", "failed", "canceled"],
  working: ["input-required", "completed", "failed", "canceled"],
  "input-required": ["working", "failed", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
};

export const canMove = (from: TaskState, to: TaskState): boolean =>
  MOVES[from].includes(to);

export const isFinal = (state: TaskState): boolean =>
  FINAL_STATES.includes(state);

const THREAD_PREFIX = "task:";

/** The thread a task's messages run in. */
export const taskThread = (id: string) => `${THREAD_PREFIX}${id}`;

/** The task a thread belongs to, or null for any other thread. */
export const taskIdOf = (thread: string): string | null =>
  thread.startsWith(THREAD_PREFIX) ? thread.slice(THREAD_PREFIX.length) : null;
