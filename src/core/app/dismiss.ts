// What waits on the human in a thread that ended is dismissed (ADR 0093): no
// agent is woken, and approved but unused grants stop working.

import type { EventPublisher } from "../../ports/events.ts";
import type { Approval } from "../../ports/store/approval.ts";
import type { Question } from "../../ports/store/question.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import type { Repositories, Transactional } from "../../ports/store/store.ts";
import { taskIdOf } from "../domain/task.ts";
import type { CancelRegistry } from "./cancel.ts";

export type Dismissed = { approvals: Approval[]; questions: Question[] };

/** A thread a cancel ended: the messages it stopped and what it dismissed. */
export type CancelledThread = Dismissed & { thread: string; ids: string[] };

/** Dismisses the thread's waits. Runs inside the caller's transaction. */
export function dismissThread(
  store: Pick<Repositories, "approvals" | "questions">,
  thread: string,
  why: string,
): Dismissed {
  return {
    approvals: store.approvals.dismissThread(thread, why),
    questions: store.questions.dismissThread(thread),
  };
}

/** Cancels the thread's messages and dismisses its waits, in the caller's transaction. */
export function endThread(
  store: Pick<MessageQueue, "cancelThread"> &
    Pick<Repositories, "approvals" | "questions">,
  thread: string,
  why: string,
): CancelledThread {
  const ids = store.cancelThread(thread, why);
  return { thread, ids, ...dismissThread(store, thread, why) };
}

/** Whether ending the thread changed anything worth announcing. */
export const changed = (c: CancelledThread): boolean =>
  c.ids.length + c.approvals.length + c.questions.length > 0;

/** Announces dismissed items, so the page drops them. Call after the commit. */
export function emitDismissed(
  events: EventPublisher | undefined,
  { approvals, questions }: Dismissed,
): void {
  for (const approval of approvals) {
    events?.emit({ type: "approval_decided", approval });
  }
  for (const question of questions) {
    events?.emit({ type: "question_answered", question });
  }
}

/** Stops the running turns and announces what a cancel did. Call after the commit. */
export function emitCancelled(
  deps: { events?: EventPublisher; cancels?: CancelRegistry },
  list: CancelledThread[],
): void {
  for (const c of list) {
    if (c.ids.length > 0) {
      deps.cancels?.abort(c.ids);
      deps.events?.emit({
        type: "thread_cancelled",
        thread: c.thread,
        messageIds: c.ids,
      });
    }
    emitDismissed(deps.events, c);
  }
}

/** Why nothing in the thread can be decided any more: its task ended badly. */
export function staleThread(
  store: Pick<Repositories, "tasks">,
  thread: string,
): string | null {
  const id = taskIdOf(thread);
  const state = id ? store.tasks.get(id)?.state : undefined;
  return state === "canceled" || state === "failed"
    ? `task ${id} is ${state}`
    : null;
}

/** Dismisses a stale thread's waits, in the caller's transaction; null if live. */
export function dismissIfStale(
  store: Pick<Repositories, "tasks" | "approvals" | "questions">,
  thread: string,
): (Dismissed & { why: string }) | null {
  const why = staleThread(store, thread);
  return why ? { why, ...dismissThread(store, thread, why) } : null;
}

/** Dismisses what ended tasks left behind; run once when the server starts. */
export function dismissStale(
  store: Transactional &
    Pick<Repositories, "tasks" | "approvals" | "questions">,
): Dismissed {
  return store.transaction(() => {
    const threads = new Set(
      [...store.approvals.open(), ...store.questions.pending()].map(
        (x) => x.thread,
      ),
    );
    const out: Dismissed = { approvals: [], questions: [] };
    for (const thread of threads) {
      const stale = dismissIfStale(store, thread);
      if (!stale) continue;
      out.approvals.push(...stale.approvals);
      out.questions.push(...stale.questions);
    }
    return out;
  });
}
