import type { Agent } from "./agent.ts";
import {
  type AgentRunner,
  releaseOrCancelled,
  type TurnResult,
} from "./runner.ts";
import { runTurn, type TurnDeps } from "./turn.ts";
import type { Envelope } from "./types.ts";

/** Runs a native (`route: provider`) agent's turn: our own loop over a model adapter. */
export class NativeRunner implements AgentRunner {
  constructor(private readonly deps: TurnDeps) {}

  async deliver(
    message: Envelope,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    try {
      const { output } = await runTurn(message, agent, this.deps, signal);
      return { status: "done", output };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return releaseOrCancelled(this.deps.store, message, error);
    }
  }
}
