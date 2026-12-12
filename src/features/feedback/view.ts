// How feedback reads in tool results, the API and the CLI (ADR 0126).
import type { Feedback } from "../../ports/store/feedback.ts";
import type { Repositories } from "../../ports/store/store.ts";
import type { TaskState } from "../../ports/store/task.ts";

export type FeedbackView = Feedback & {
  /** The triage task's state, so a failed or stopped triage shows. */
  triageState?: TaskState;
};

export function feedbackView(
  store: Pick<Repositories, "tasks">,
  f: Feedback,
): FeedbackView {
  const triage = f.triageTaskId ? store.tasks.get(f.triageTaskId) : null;
  return { ...f, ...(triage && { triageState: triage.state }) };
}

/** One line per feedback, for the CLI and notices. */
export function feedbackLine(v: FeedbackView): string {
  const cats = v.categories.length ? ` [${v.categories.join(", ")}]` : "";
  const triage = v.triageTaskId
    ? ` triage ${v.triageTaskId}${v.triageState ? ` (${v.triageState})` : ""}`
    : "";
  return `${v.id}  ${v.taskId}  ${v.agent}  ${v.rating}${cats}  ${v.status}${triage}  by ${v.givenBy}`;
}
