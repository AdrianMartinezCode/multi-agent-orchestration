// Answering an agent's question (ADR 0055). The answer reaches the agent as a
// message from the human in the same thread, like an approval's wake-up.

import { dismissIfStale, emitDismissed } from "../../../core/app/dismiss.ts";
import type { Envelope } from "../../../core/domain/types.ts";
import type { EventPublisher } from "../../../ports/events.ts";
import type { Question } from "../../../ports/store/question.ts";
import type { MessageQueue } from "../../../ports/store/queue.ts";
import type {
  Repositories,
  Transactional,
} from "../../../ports/store/store.ts";

/** What answering a question writes to: the question, its wake-up message, and what ends with a thread. */
export type AnswerPorts = Pick<MessageQueue, "get" | "enqueue"> &
  Transactional &
  Pick<Repositories, "questions" | "approvals" | "tasks">;

export type QuestionAnswer = {
  /** Options chosen; each must be one the agent offered. */
  choices?: string[];
  /** Free text: the whole answer, or added to the choices ("Other…"). */
  text?: string;
};

/** Why an answer was refused, with the HTTP status that fits. */
export class AnswerError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

/** The answer as one line of text, or an error when it does not fit the question. */
export function answerText(q: Question, a: QuestionAnswer): string {
  const choices = a.choices ?? [];
  const text = a.text?.trim() ?? "";
  const unknown = choices.find((c) => !q.options.includes(c));
  if (unknown !== undefined) {
    throw new AnswerError(
      `'${unknown}' is not an option of question ${q.id}`,
      400,
    );
  }
  if (choices.length > 1 && !q.multiple) {
    throw new AnswerError(`question ${q.id} takes one option`, 400);
  }
  if (choices.length === 0 && text === "") {
    throw new AnswerError("an answer needs a choice or some text", 400);
  }
  return [choices.join(", "), text].filter(Boolean).join(" — ");
}

/**
 * Marks the question answered and sends the answer to the agent, in one
 * transaction; events follow the commit.
 */
export function answerQuestion(
  deps: {
    store: AnswerPorts;
    events?: EventPublisher;
  },
  id: string,
  a: QuestionAnswer,
  /**
   * The outside session that relayed this answer: `confirmed` by the human on
   * the page (ADR 0144), or `trusted` by their setting (ADR 0146).
   */
  relay?: { by: string; how: "confirmed" | "trusted" },
): { question: Question; message: Envelope } {
  const { store } = deps;
  const current = store.questions.get(id);
  if (!current) throw new AnswerError(`no question ${id}`, 404);
  if (current.status !== "pending") {
    throw new AnswerError(`question ${id} is already answered`, 409);
  }
  const answer = answerText(current, a);
  const out = store.transaction(() => {
    const stale = dismissIfStale(store, current.thread);
    // Returned, not thrown, so the dismissal commits (ADR 0093).
    if (stale) return { stale };
    const question = store.questions.answer(
      id,
      answer,
      relay?.how === "trusted" ? "relayed" : "human",
    );
    const trigger = store.get(question.messageId);
    const message = store.enqueue({
      thread: question.thread,
      from: "human",
      to: question.agent,
      kind: "reply",
      replyTo: question.messageId,
      cause: question.messageId,
      body: `Answer to your question ${id} ("${firstLine(question.question)}"): ${answer}${relay ? ` (relayed by ${relay.by}, ${relay.how === "trusted" ? "trusted by the human setting" : "confirmed by the human"})` : ""}`,
      hops: trigger?.hops ?? 0,
    });
    return { question, message };
  });
  if ("stale" in out) {
    emitDismissed(deps.events, out.stale);
    throw new AnswerError(
      `question ${id} belongs to an ended task (${out.stale.why}); dismissed`,
      409,
    );
  }
  const { question, message } = out;
  deps.events?.emit({ type: "question_answered", question });
  deps.events?.emit({ type: "message_queued", message });
  return { question, message };
}

const firstLine = (s: string) => {
  const line = s.trim().split("\n", 1)[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
};

/** The CLI's one text: an exact option is chosen, anything else is free text. */
export function fromText(q: Question, text: string): QuestionAnswer {
  return q.options.includes(text.trim())
    ? { choices: [text.trim()] }
    : { text };
}
