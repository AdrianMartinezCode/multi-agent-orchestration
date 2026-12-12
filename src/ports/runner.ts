import type { Agent } from "../core/domain/agent.ts";
import type { Envelope } from "../core/domain/types.ts";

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
