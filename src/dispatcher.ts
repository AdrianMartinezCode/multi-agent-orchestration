import type { Agent } from "./agent.ts";
import type { EventBus } from "./events.ts";
import { describeDecision, type Gate } from "./gate.ts";
import type { AgentRunner, TurnOutcome, TurnResult } from "./runner.ts";
import type { Store } from "./store.ts";
import { threadContext } from "./thread-context.ts";
import type { AgentId, Envelope, Route } from "./types.ts";

export type DispatcherDeps = {
  store: Store;
  /** Looked up on every claim, so an agent folder added while running is found. */
  agents: (id: AgentId) => Agent | undefined;
  runners: Partial<Record<Route, AgentRunner>>;
  /** Checks each turn before it runs (`turn_limit/1`, ADR 0035). */
  gate: Gate;
  events?: EventBus;
  onTurn?: (outcome: TurnOutcome) => void;
};

/** The gate's fail-closed rule (ADR 0031): the rules did not load or answer. */
const RULES_ERROR = "rules_error/0";

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/**
 * Claims queued messages one at a time and hands each to the runner for its
 * agent's route (ADR 0020).
 */
export class Dispatcher {
  constructor(private readonly deps: DispatcherDeps) {}

  /**
   * Claims the next queued message and runs its turn. "idle" when nothing is
   * queued; "paused" when the rules do not load, with the message left queued.
   */
  async runOnce(): Promise<"worked" | "idle" | "paused"> {
    const message = this.deps.store.claimNext();
    if (!message) return "idle";
    const outcome = await this.dispatch(message);
    if (outcome === "paused") return "paused";
    this.deps.onTurn?.(outcome);
    return "worked";
  }

  /**
   * Runs turns until the queue is empty or the rules pause it. The gate's turn
   * limit ends loops; `maxTurns` is only a guard for tests.
   */
  async runUntilIdle(opts: { maxTurns?: number } = {}): Promise<{
    turns: number;
    stopped: "idle" | "paused" | "max_turns";
  }> {
    let turns = 0;
    while (opts.maxTurns === undefined || turns < opts.maxTurns) {
      const ran = await this.runOnce();
      if (ran !== "worked") return { turns, stopped: ran };
      turns++;
    }
    return { turns, stopped: "max_turns" };
  }

  private async dispatch(message: Envelope): Promise<TurnOutcome | "paused"> {
    const { store, agents, runners, events, gate } = this.deps;
    const agent = agents(message.to);
    if (!agent) {
      const error = `unknown agent '${message.to}'`;
      store.fail(message.id, error);
      return this.finished(message, { status: "failed", error });
    }

    let spec: ReturnType<Agent["load"]>;
    try {
      spec = agent.load();
    } catch (err) {
      // A broken agent.md may be fixed before the next attempt.
      events?.emit({ type: "turn_started", agent: agent.id, message });
      const error = errorMessage(err);
      store.release(message.id, error);
      return this.finished(message, { status: "released", error });
    }

    const check = await gate({
      agent: spec.id,
      action: { kind: "turn" },
      spec,
      thread: threadContext(store, message),
    });
    if (check.rule === RULES_ERROR) {
      // Not the message's fault: keep it queued, attempts unchanged.
      store.unclaim(message.id);
      return "paused";
    }
    events?.emit({ type: "turn_started", agent: agent.id, message });
    if (check.decision !== "allow") {
      const error = describeDecision(check);
      store.transaction(() => {
        store.audit({
          agent: spec.id,
          action: "turn",
          args: {},
          decision: check.decision,
          rule: check.rule,
          messageId: message.id,
        });
        store.fail(message.id, error);
      });
      return this.finished(message, { status: "failed", error });
    }

    const route: Route = spec.route;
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
