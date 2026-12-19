import { resolve } from "node:path";
import { PluginError, type PluginIssue, type Trust } from "../domain/plugin.ts";
import { overlapSentence, overlapsCore } from "../domain/overlap.ts";
import type { PluginsDeps } from "./deps.ts";

export type Validation = {
  /** The manifest's id, null when plugin.md does not load. */
  id: string | null;
  path: string;
  agents: string[];
  errors: PluginIssue[];
  /** Things worth a look that never stop a registration (ADR 0163). */
  warnings: PluginIssue[];
  trust: Trust;
};

/** One `overlaps_core` warning for each plugin agent a core agent could do the work of. */
function overlapWarnings(deps: PluginsDeps, agents: string[]): PluginIssue[] {
  const core = deps.coreAgents();
  return agents.flatMap((agent) => {
    const bare = agent.slice(agent.indexOf(".") + 1);
    const coreId = overlapsCore(bare, core);
    if (coreId === null) return [];
    return [
      {
        file: `agents/${bare}/agent.md`,
        field: null,
        problem: overlapSentence(agent, coreId),
        code: "overlaps_core" as const,
      },
    ];
  });
}

/**
 * What loading the plugin of a registered id or a repo path would say, without
 * registering anything. Code the human has not trusted shows as an error, as it
 * does once registered.
 */
export function validate(deps: PluginsDeps, target: string): Validation {
  const entry = deps.registry.read().find((e) => e.id === target);
  const path = entry?.path ?? resolve(target);
  if (!entry && !deps.source.exists(path)) {
    throw new PluginError(
      "unknown_plugin",
      `'${target}' is neither a registered plugin nor a folder`,
    );
  }
  const trustedHash = entry?.trustedHash ?? "";
  const found = deps.source.inspect(path, deps.serverRoot, trustedHash);
  return {
    id: found.manifest?.id ?? null,
    path,
    agents: found.agents,
    errors: found.errors,
    warnings: overlapWarnings(deps, found.agents),
    trust: deps.source.exists(path)
      ? deps.source.trustOf(path, trustedHash)
      : "none",
  };
}
