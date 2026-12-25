import type { AgentRunner, TurnResult } from "../../ports/runner.ts";
import type { Agent } from "../domain/agent.ts";
import type { Envelope } from "../domain/types.ts";
import { runTurn, type TurnDeps } from "./runners/native.ts";
import { releaseOrCancelled } from "./runners/release.ts";
import { whenFree } from "./when-free.ts";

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
      return whenFree(this.deps.clock, "release turn", () =>
        releaseOrCancelled(this.deps.store, message, error),
      );
    }
  }
}
