import type { PluginEntry, PluginIssue, Trust } from "../domain/plugin.ts";
import type { PluginsDeps } from "./deps.ts";
import { brokenReason } from "./roots.ts";

/** One plugin as `plugins list` shows it. */
export type PluginView = PluginEntry & {
  name: string | null;
  version: string | null;
  trust: Trust;
  /** Why it loads nothing, naming its path; null when intact. */
  broken: string | null;
  /** The ids of the agents that load. */
  agents: string[];
  errors: PluginIssue[];
};

/** Every registered plugin with its trust, agents and load errors, read fresh. */
export function list(deps: PluginsDeps): PluginView[] {
  return deps.registry.read().map((entry) => {
    const broken = brokenReason(deps, entry);
    if (broken) {
      return {
        ...entry,
        name: null,
        version: null,
        trust: entry.trustedHash ? "stale" : "none",
        broken,
        agents: [],
        errors: [],
      };
    }
    const found = deps.source.inspect(
      entry.path,
      deps.serverRoot,
      entry.trustedHash,
    );
    const errors = [...found.errors];
    if (found.manifest && found.manifest.id !== entry.id) {
      errors.push({
        file: `${entry.path}/.agentbus/plugin.md`,
        field: "id",
        problem: `is '${found.manifest.id}' but the plugin was registered as '${entry.id}': remove and add it again`,
      });
    }
    return {
      ...entry,
      name: found.manifest?.name ?? null,
      version: found.manifest?.version ?? null,
      trust: deps.source.trustOf(entry.path, entry.trustedHash),
      broken: null,
      agents: found.agents,
      errors,
    };
  });
}
