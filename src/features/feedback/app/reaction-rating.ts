// A rating read from the human's reaction to a finished task (ADR 0172). It is
// stored as a plain note: it never starts a triage, and it never overwrites a
// rating anyone gave on purpose. Reading the reaction is not done here.

import { readableTask } from "../../../core/app/task-service.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type {
  Repositories,
  Transactional,
} from "../../../ports/store/store.ts";
import type { Caller } from "../../../ports/store/task.ts";
import type { Feedback, FeedbackRepos, Rating } from "../ports/store.ts";
import { TEXT_MAX } from "./service.ts";

export type Reaction = {
  taskId: string;
  rating: Rating;
  /** What the human wants next time, in the reader's words. */
  lesson?: string;
  /** The human's own words the rating was read from. */
  quote?: string;
};

const clip = (s: string | undefined) => {
  const t = s?.trim();
  return t ? t.slice(0, TEXT_MAX) : undefined;
};

/**
 * Stores the rating for the finished task `caller` created, or returns null
 * when it must not: the task has not ended, or any giver already gave it a
 * rating that is not a reaction. An earlier reaction of the caller is replaced;
 * a later `give_feedback` by the caller replaces the reaction the same way.
 */
export function recordReaction(
  store: FeedbackRepos & Pick<Repositories, "tasks"> & Transactional,
  caller: Caller,
  reaction: Reaction,
): Feedback | null {
  const task = readableTask(store, caller, reaction.taskId);
  if (!isFinal(task.state)) return null;
  return store.transaction(() => {
    const given = store.feedback.list({ taskId: task.id, limit: 1000 });
    if (given.some((f) => f.source !== "reaction")) return null;
    const lesson = clip(reaction.lesson);
    const quote = clip(reaction.quote);
    const f = store.feedback.upsert({
      taskId: task.id,
      agent: task.agent,
      givenBy: caller,
      source: "reaction",
      rating: reaction.rating,
      categories: [],
      ...(lesson && { comment: lesson }),
      ...(quote && { quote }),
      status: "noted",
    });
    store.tasks.append(task.id, "feedback.given", {
      feedback: f.id,
      by: caller,
      rating: f.rating,
      categories: f.categories,
      updated: given.some((g) => g.givenBy === caller),
      source: "reaction",
    });
    return f;
  });
}
