// What features add to an agent's context (ADR 0132): each feature's section,
// in registry order, built at load and again for each turn.

import type { AgentSpec } from "../core/domain/types.ts";
import type { Repositories } from "../ports/store/store.ts";
import { registry } from "./registry.ts";
import type { TurnContext } from "./types.ts";

/** The features' non-empty context sections, joined by a blank line. */
export function featureContext(spec: AgentSpec, turn: TurnContext): string {
  return registry.features
    .map((f) => f.context?.(spec, turn) ?? "")
    .filter((s) => s !== "")
    .join("\n\n");
}

/** `spec` with the features' context for this turn. */
export function withTurnContext(
  spec: AgentSpec,
  store: Pick<Repositories, "tasks">,
  thread: string,
  memoryRoot: string,
  pluginAgentsOf: TurnContext["pluginAgentsOf"] = () => null,
): AgentSpec {
  return {
    ...spec,
    featureContext: featureContext(spec, {
      memoryRoot,
      store,
      thread,
      pluginAgentsOf,
    }),
  };
}
