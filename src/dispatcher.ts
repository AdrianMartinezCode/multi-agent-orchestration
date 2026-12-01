import type { Agent } from "./agent.ts";
import type { EventBus } from "./events.ts";
import type { AgentRunner, TurnOutcome, TurnResult } from "./runner.ts";
import type { Store } from "./store.ts";
import type { AgentId, Envelope, Route } from "./types.ts";

/** Safety stop for `runUntilIdle`, not a rule: hop and turn limits arrive in iteration 5. */
export const DEFAULT_MAX_TURNS = 50;

export type DispatcherDeps = {
  store: Store;
  /** Looked up on every claim, so an agent folder added while running is found. */
  agents: (id: AgentId) => Agent | undefined;
  runners: Partial<Record<Route, AgentRunner>>;
  events?: EventBus;
  onTurn?: (outcome: TurnOutcome) => void;
};

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * Claims queued messages one at a time and hands each to the runner for its
 * agent's route (ADR 0020).
 */
export class Dispatcher {
  constructor(private readonly deps: DispatcherDeps) {}

  /** Claims the next queued message and runs its turn. "idle" when nothing is queued. */
  async runOnce(): Promise<"worked" | "idle"> {
    const message = this.deps.store.claimNext();
    if (!message) return "idle";
    const outcome = await this.dispatch(message);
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

  private async dispatch(message: Envelope): Promise<TurnOutcome> {
    const { store, agents, runners, events } = this.deps;
    const agent = agents(message.to);
    if (!agent) {
      const error = `unknown agent '${message.to}'`;
      store.fail(message.id, error);
      return this.finished(message, { status: "failed", error });
    }
    events?.emit({ type: "turn_started", agent: agent.id, message });

    let route: Route;
    try {
      route = agent.load().route;
    } catch (err) {
      // A broken agent.md may be fixed before the next attempt.
      const error = errorMessage(err);
      store.release(message.id, error);
      return this.finished(message, { status: "released", error });
    }
    const runner = runners[route];
    if (!runner) {
      const error = `no runner for route '${route}'`;
      store.fail(message.id, error);
      return this.finished(message, { status: "failed", error });
    }
    return this.finished(message, await runner.deliver(message, agent));
  }

  private finished(message: Envelope, result: TurnResult): TurnOutcome {
    const { status, output, error } = result;
    this.deps.events?.emit({
      type: "turn_finished",
      agent: message.to,
      messageId: message.id,
      status,
      ...(output !== undefined && { output }),
      ...(error !== undefined && { error }),
    });
    return { message, status, ...(error !== undefined && { error }) };
  }
}
