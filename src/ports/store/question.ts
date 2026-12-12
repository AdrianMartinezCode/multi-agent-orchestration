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
  /** pending → answered. Throws when not pending. */
  answer(id: string, answer: string): Question;
  /** The thread's pending questions → answered with nothing; returns them. */
  dismissThread(thread: string): Question[];
}
