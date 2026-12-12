import type { Agent } from "./agent.ts";
import type { Envelope } from "./core/domain/types.ts";
import type { Store } from "./store.ts";

/** `cancelled`: the human stopped the thread while the turn ran (ADR 0058). */
export type TurnStatus = "done" | "released" | "failed" | "cancelled";

/** What a runner reports for one delivered message. */
export type TurnResult = {
  status: TurnStatus;
  /** The turn's final text, when it committed. */
  output?: string;
  error?: string;
  /** The runner's turn timer stopped the turn (ADR 0116); only on `released`. */
  timedOut?: true;
};

/** What the dispatcher reports for one claimed message. */
export type TurnOutcome = {
  message: Envelope;
  status: TurnStatus;
  error?: string;
  timedOut?: true;
};

/**
 * Runs one turn for a claimed message (ADR 0004, trimmed in ADR 0020). The runner
 * owns the message's next state: it commits with `complete`, or calls `release`/`fail`.
 * Never throws.
 */
export interface AgentRunner {
  /** `signal` aborts when the human cancels the thread (ADR 0058). */
  deliver(
    message: Envelope,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<TurnResult>;
}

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
