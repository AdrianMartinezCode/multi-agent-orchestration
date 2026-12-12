import type { ThreadContext } from "../../ports/gate.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import type { Envelope } from "../domain/types.ts";

/** The gate's view of the thread a message belongs to (ADR 0035). */
export function threadContext(
  store: Pick<ThreadQueries, "threadTurns" | "threadTainted">,
  message: Envelope,
): ThreadContext {
  return {
    id: message.thread,
    hops: message.hops,
    turns: store.threadTurns(message.thread),
    tainted: store.threadTainted(message.thread),
  };
}
