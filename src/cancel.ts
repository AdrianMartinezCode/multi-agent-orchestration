// Stopping a thread's flow (ADR 0058): queued messages never run, running
// turns stop and commit nothing.
import { emitCancelled, endThread } from "./dismiss.ts";
import type { EventBus } from "./events.ts";
import type { Store } from "./store.ts";
import { taskThreadCancelled } from "./tasks.ts";

export const CANCELLED = "cancelled by the human";

/** Running turns by message id, so a cancel can stop them. */
export class CancelRegistry {
  private readonly running = new Map<string, AbortController>();

  /** Called by the dispatcher when a turn starts; `done` when it ends. */
  start(messageId: string): AbortSignal {
    const controller = new AbortController();
    this.running.set(messageId, controller);
    return controller.signal;
  }

  done(messageId: string): void {
    this.running.delete(messageId);
  }

  /**
   * Aborts the turns of every `thread_cancelled` event, so a cancel from any
   * path (a turn's commit, a failed task) stops running work (ADR 0090).
   * Returns the unsubscribe function.
   */
  follow(events: EventBus): () => void {
    return events.subscribe((e) => {
      if (e.type === "thread_cancelled") this.abort(e.messageIds);
    });
  }

  /** Aborts the running turns among `messageIds`; returns how many there were. */
  abort(messageIds: string[]): number {
    let n = 0;
    for (const id of messageIds) {
      const c = this.running.get(id);
      if (c) {
        c.abort(new Error(CANCELLED));
        n += 1;
      }
    }
    return n;
  }
}

/**
 * Cancels every queued or running message of a thread: they are marked failed
 * ("cancelled by the human") in one transaction, then running turns are
 * aborted. A turn that is not aborted in time still cannot commit, because
 * completing needs the message to be claimed (ADR 0014).
 */
export function cancelThread(
  deps: { store: Store; cancels?: CancelRegistry; events?: EventBus },
  thread: string,
): { messageIds: string[]; stopped: number; dismissed: number } {
  const own = deps.store.transaction(() =>
    endThread(deps.store, thread, CANCELLED),
  );
  const stopped = deps.cancels?.abort(own.ids) ?? 0;
  // Tasks below this one stop too (ADR 0090).
  const subtasks = taskThreadCancelled(deps.store, thread, deps.events);
  const ended = [own, ...subtasks];
  emitCancelled(deps, ended);
  const dismissed = ended.reduce(
    (n, c) => n + c.approvals.length + c.questions.length,
    0,
  );
  return { messageIds: own.ids, stopped, dismissed };
}
