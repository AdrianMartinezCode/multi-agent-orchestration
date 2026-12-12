import type { Envelope } from "../domain/types.ts";
import type { ThreadContext } from "../../ports/gate.ts";
import type { Store } from "../../ports/store/store.ts";

/** The gate's view of the thread a message belongs to (ADR 0035). */
export function threadContext(store: Store, message: Envelope): ThreadContext {
  return {
    id: message.thread,
    hops: message.hops,
    turns: store.threadTurns(message.thread),
    tainted: store.threadTainted(message.thread),
  };
}
