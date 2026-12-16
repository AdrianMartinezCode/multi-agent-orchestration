// Questions an agent asks the human (ADR 0055): pending until answered.

import type { Question } from "../../core/domain/question.ts";

export type { Question };

export type NewQuestion = Pick<
  Question,
  "id" | "agent" | "thread" | "messageId" | "question" | "options" | "multiple"
>;

export interface QuestionStore {
  add(q: NewQuestion): Question;
  get(id: string): Question | null;
  pending(): Question[];
  /** pending → answered, by the human unless `by` says a trusted relay (ADR 0146). Throws when not pending. */
  answer(id: string, answer: string, by?: "human" | "relayed"): Question;
  /** Stores a relayed answer on a pending question, replacing the last. Throws when not pending. */
  propose(
    id: string,
    p: { choices?: string[]; text?: string; answer: string; by: string },
  ): Question;
  /** The thread's pending questions → answered with nothing; returns them. */
  dismissThread(thread: string): Question[];
}
