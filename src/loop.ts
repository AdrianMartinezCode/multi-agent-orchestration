import type { Agent } from "./agent.ts";
import { releaseOrCancelled } from "./core/app/runners/release.ts";
import type { Envelope } from "./core/domain/types.ts";
import type { AgentRunner, TurnResult } from "./ports/runner.ts";
import { runTurn, type TurnDeps } from "./turn.ts";

/** Runs a `runner: native` agent's turn: our own loop over a model adapter. */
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
