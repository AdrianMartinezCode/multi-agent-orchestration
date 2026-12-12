// Questions an agent asks the human (ADR 0055): pending until answered.
import type { AgentId } from "../../core/domain/types.ts";

export type Question = {
  /** Short id the human types: `pnpm cli answer <id> "<text>"`. */
  id: string;
  agent: AgentId;
  thread: string;
  /** The message whose turn asked. */
  messageId: string;
  question: string;
  /** Choices the agent offered; empty for a free-text question. */
  options: string[];
  /** Whether several options may be chosen. */
  multiple: boolean;
  status: "pending" | "answered";
  answer?: string;
  createdAt: string;
  answeredAt?: string;
  /** `cancel`: dismissed with its thread, without an answer (ADR 0093). */
  answeredBy?: "human" | "cancel";
};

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
