import type { Agent } from "./agent.ts";
import { runTurn, type TurnDeps } from "./turn.ts";
import type { AgentId, Envelope } from "./types.ts";

/** Safety stop for `runUntilIdle`, not a rule: hop and turn limits arrive in iteration 5. */
export const DEFAULT_MAX_TURNS = 50;

export type TurnOutcome = {
  message: Envelope;
  status: "done" | "released" | "failed";
  error?: string;
};

export type RunnerDeps = TurnDeps & {
  agents: Map<AgentId, Agent>;
  onTurn?: (outcome: TurnOutcome) => void;
};

/** Runs native agents' turns one message at a time from the durable queue. */
export class NativeRunner {
  constructor(private readonly deps: RunnerDeps) {}

  /** Claims the next queued message and runs its turn. "idle" when nothing is queued. */
  async runOnce(): Promise<"worked" | "idle"> {
    const message = this.deps.store.claimNext();
    if (!message) return "idle";
    const outcome = await this.deliver(message);
    this.deps.onTurn?.(outcome);
    return "worked";
  }

  /** Runs turns until the queue is empty or `maxTurns` turns have run. */
  async runUntilIdle(
    opts: { maxTurns?: number } = {},
  ): Promise<{ turns: number; stopped: "idle" | "max_turns" }> {
    const maxTurns = opts.maxTurns ?? DEFAULT_MAX_TURNS;
    let turns = 0;
    while (turns < maxTurns) {
      if ((await this.runOnce()) === "idle") return { turns, stopped: "idle" };
      turns++;
    }
    return { turns, stopped: "max_turns" };
  }

  /** One turn for a claimed message. Never throws: failures go back to the queue. */
  private async deliver(message: Envelope): Promise<TurnOutcome> {
    const { store, agents, events } = this.deps;
    const agent = agents.get(message.to);
    if (!agent) {
      const error = `unknown agent '${message.to}'`;
      store.fail(message.id, error);
      return this.finished({ message, status: "failed", error });
    }
    events?.emit({ type: "turn_started", agent: agent.id, message });
    try {
      const { output } = await runTurn(message, agent, this.deps);
      return this.finished({ message, status: "done" }, output);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Back to queued; claimNext marks it failed once it used every attempt.
      store.release(message.id, error);
      return this.finished({ message, status: "released", error });
    }
  }

  private finished(outcome: TurnOutcome, output?: string): TurnOutcome {
    const { message, status, error } = outcome;
    this.deps.events?.emit({
      type: "turn_finished",
      agent: message.to,
      messageId: message.id,
      status,
      ...(output !== undefined && { output }),
      ...(error !== undefined && { error }),
    });
    return outcome;
  }
}
