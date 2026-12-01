import type { Agent } from "./agent.ts";
import type { Envelope } from "./types.ts";

export type TurnStatus = "done" | "released" | "failed";

/** What a runner reports for one delivered message. */
export type TurnResult = {
  status: TurnStatus;
  /** The turn's final text, when it committed. */
  output?: string;
  error?: string;
};

/** What the dispatcher reports for one claimed message. */
export type TurnOutcome = {
  message: Envelope;
  status: TurnStatus;
  error?: string;
};

/**
 * Runs one turn for a claimed message (ADR 0004, trimmed in ADR 0020). The runner
 * owns the message's next state: it commits with `complete`, or calls `release`/`fail`.
 * Never throws.
 */
export interface AgentRunner {
  deliver(message: Envelope, agent: Agent): Promise<TurnResult>;
}
