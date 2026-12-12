// A task whose turn hit the runner's turn timer is resumed once, then fails
// (ADR 0116). The pieces tasks.ts and the Claude runners share.

import type { Repositories } from "../../ports/store/store.ts";
import type { Task } from "../../ports/store/task.ts";
import { taskIdOf } from "../domain/task.ts";
import type { Envelope } from "../domain/types.ts";

/** Told to the agent on the one resumed turn after a timeout. */
export const RESUME_NOTE =
  "[runtime] Your last turn was stopped because it ran too long. Finish in short turns: commit your work first, then continue in small steps.";

/** How many turns of the task the timer has stopped (the count is per task). */
export const timeoutCount = (
  store: Pick<Repositories, "tasks">,
  taskId: string,
): number => store.tasks.eventsOfType(taskId, "run.timeout").length;

/**
 * The note for a turn that resumes after a timeout: the task has exactly one
 * `run.timeout` and it was for this message. A second timeout fails the task,
 * so no later turn needs one.
 */
export function resumeNote(
  store: Pick<Repositories, "tasks">,
  message: Envelope,
): string | undefined {
  const id = taskIdOf(message.thread);
  if (!id) return undefined;
  const timeouts = store.tasks.eventsOfType(id, "run.timeout");
  return timeouts.length === 1 && timeouts[0]?.data.messageId === message.id
    ? RESUME_NOTE
    : undefined;
}

/** The note first, then the prompt. */
export const withNote = (note: string | undefined, prompt: string): string =>
  note === undefined ? prompt : `${note}\n\n${prompt}`;

/** What an agent caller reads after the first timeout. */
export const resumedBody = (task: Task, error: string): string =>
  `Task ${task.id} (${task.agent}) timed out (${error}) and was resumed once. Nothing to do; it fails if it times out again.`;

/** The error a task fails with after its second timeout. */
export const timedOutTwice = (error: string): string =>
  `timed out twice: ${error}`;
