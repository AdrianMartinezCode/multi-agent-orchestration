import type { Agent } from "./agent.ts";
import type { AgentRunner, TurnResult } from "./runner.ts";
import { runTurn, type TurnDeps } from "./turn.ts";
import type { Envelope } from "./types.ts";

/** Runs a native (`route: provider`) agent's turn: our own loop over a model adapter. */
export class NativeRunner implements AgentRunner {
  constructor(private readonly deps: TurnDeps) {}

  async deliver(message: Envelope, agent: Agent): Promise<TurnResult> {
    try {
      const { output } = await runTurn(message, agent, this.deps);
      return { status: "done", output };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      // Back to queued; claimNext marks it failed once it used every attempt.
      this.deps.store.release(message.id, error);
      return { status: "released", error };
    }
  }
}
