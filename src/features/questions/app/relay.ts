// An outside session relays its human's answer; it counts only once the human
// confirms it on the page (ADR 0144), or at once when the human set the caller
// as trusted from the CLI (ADR 0146). `confirmProposal` is the one new caller
// of `answerQuestion`: the page's route calls it, and `relayAnswer` for a
// trusted caller.

import { staleThread } from "../../../core/app/dismiss.ts";
import { readableTask, TaskError } from "../../../core/app/task-service.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { EventPublisher } from "../../../ports/events.ts";
import type { Question } from "../../../ports/store/question.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import type { Caller } from "../../../ports/store/task.ts";
import {
  AnswerError,
  type AnswerPorts,
  answerQuestion,
  answerText,
  type QuestionAnswer,
} from "./answer.ts";

/** What proposing reads and writes: the questions, and the tasks that say whose they are. */
export type ProposePorts = Pick<Repositories, "questions" | "tasks">;

/**
 * Stores `answer` as `caller`'s proposal on a question of a live task in its
 * trees (the scope of `decide_approval`). The question stays pending and
 * nothing is sent; a new proposal replaces the old one.
 */
export function proposeAnswer(
  deps: { store: ProposePorts; events?: EventPublisher },
  caller: Caller,
  id: string,
  answer: QuestionAnswer,
): { question: Question; taskId: string } {
  const { store } = deps;
  const q = store.questions.get(id);
  const refused = new TaskError(
    `no pending question ${id} of yours`,
    "not_found",
  );
  if (q?.status !== "pending") throw refused;
  const taskId = taskIdOf(q.thread);
  if (
    !taskId ||
    staleThread(store, q.thread) ||
    !inTreeOf(store, caller, taskId)
  ) {
    throw refused;
  }
  let line: string;
  try {
    line = answerText(q, answer);
  } catch (e) {
    if (e instanceof AnswerError) throw new TaskError(e.message, "bad_request");
    throw e;
  }
  const text = answer.text?.trim();
  const question = store.questions.propose(id, {
    ...(answer.choices?.length && { choices: answer.choices }),
    ...(text && { text }),
    answer: line,
    by: caller,
  });
  deps.events?.emit({ type: "question_proposed", question });
  return { question, taskId };
}

/** Whether the human trusts `caller`'s relayed answers; read on every call, so revoking is immediate (ADR 0146). */
export function trustsAnswers(
  store: Pick<Repositories, "externals">,
  caller: Caller,
): boolean {
  if (!caller.startsWith("external:")) return false;
  const name = caller.slice("external:".length);
  return store.externals.get(name)?.trustsAnswers === true;
}

/**
 * `proposeAnswer`, and when the human trusts `caller`, the answer at once: the
 * proposal stays as the record and is confirmed in code with every check of the
 * page's confirm (ADR 0146). Otherwise it waits for the page's Confirm.
 */
export function relayAnswer(
  deps: {
    store: ProposePorts & AnswerPorts & Pick<Repositories, "externals">;
    events?: EventPublisher;
  },
  caller: Caller,
  id: string,
  answer: QuestionAnswer,
): { question: Question; taskId: string; applied: boolean } {
  const proposed = proposeAnswer(deps, caller, id, answer);
  const at = proposed.question.proposal?.at;
  if (!at || !trustsAnswers(deps.store, caller)) {
    return { ...proposed, applied: false };
  }
  const { question } = confirmProposal(deps, id, at, "trusted");
  return { question, taskId: proposed.taskId, applied: true };
}

/**
 * The human confirmed the proposal made at `proposedAt`: it becomes the
 * answer. A proposal swapped since the page loaded is a 409, so the human
 * never confirms an answer they did not see. `trusted` is the human's setting
 * confirming it in code (ADR 0146).
 */
export function confirmProposal(
  deps: { store: AnswerPorts; events?: EventPublisher },
  id: string,
  proposedAt: string,
  how: "confirmed" | "trusted" = "confirmed",
): { question: Question } {
  const q = deps.store.questions.get(id);
  if (!q) throw new AnswerError(`no question ${id}`, 404);
  if (q.status !== "pending") {
    throw new AnswerError(`question ${id} is already answered`, 409);
  }
  const p = q.proposal;
  if (!p) throw new AnswerError(`question ${id} has no proposal`, 409);
  if (p.at !== proposedAt) {
    throw new AnswerError(
      `the proposal on question ${id} changed; look at it again`,
      409,
    );
  }
  return answerQuestion(
    deps,
    id,
    {
      ...(p.choices && { choices: p.choices }),
      ...(p.text && { text: p.text }),
    },
    { by: p.by, how },
  );
}

/** Whether the task is the caller's, or below one of the caller's. */
function inTreeOf(
  store: Pick<Repositories, "tasks">,
  caller: Caller,
  taskId: string,
): boolean {
  try {
    readableTask(store, caller, taskId);
    return true;
  } catch (e) {
    if (e instanceof TaskError) return false;
    throw e;
  }
}
