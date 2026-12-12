import type { TurnResult } from "../../../ports/runner.ts";
import type { Store } from "../../../ports/store/store.ts";
import type { Envelope } from "../../domain/types.ts";

/**
 * What a runner reports for a turn that did not commit: cancelled when the
 * message is no longer claimed (the human cancelled it), otherwise released
 * back to the queue with `error`.
 */
export function releaseOrCancelled(
  store: Store,
  message: Envelope,
  error: string,
  opts: { timedOut?: boolean } = {},
): TurnResult {
  const current = store.get(message.id);
  if (current?.status !== "claimed") {
    return { status: "cancelled", error: current?.lastError ?? error };
  }
  // Back to queued; claimNext marks it failed once it used every attempt.
  store.release(message.id, error);
  return {
    status: "released",
    error,
    ...(opts.timedOut && { timedOut: true }),
  };
}
