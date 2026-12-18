// Which agent a name in a definitions file means (ADR 0154): a plugin's own
// first, then core's. The ids are in core/domain/plugin-ids.ts.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentNames,
  localName,
  type PluginScope,
} from "../../core/domain/plugin-ids.ts";
import type { LoadedPlugin } from "../../core/domain/plugin-manifest.ts";

const hasAgentFolder = (agentsDir: string, folder: string): boolean =>
  existsSync(join(agentsDir, folder, "agent.md"));

/** The scope of a loaded plugin, whose short names fall back to the core project's agents. */
export function scopeOf(
  plugin: LoadedPlugin,
  coreAgentsDir: string,
): PluginScope {
  return {
    id: plugin.manifest.id,
    coreAgentsDir,
    workspaces: plugin.manifest.workspaces,
  };
}

/**
 * The names a file in the project of `agentsDir` uses. Without a `scope` that is
 * core: a name is the id. In a plugin a short name is `<plugin>.<name>` when the
 * plugin has the agent, else it is left alone for core.
 */
export function agentNamesFor(
  agentsDir: string,
  scope?: PluginScope,
): AgentNames {
  if (!scope) {
    return {
      resolve: (name) => name,
      has: (id) => hasAgentFolder(agentsDir, id),
    };
  }
  return {
    resolve: (name) =>
      name.includes(".") || !hasAgentFolder(agentsDir, name)
        ? name
        : `${scope.id}.${name}`,
    has: (id) => {
      const own = localName(scope.id, id);
      if (own !== undefined) return hasAgentFolder(agentsDir, own);
      return !id.includes(".") && hasAgentFolder(scope.coreAgentsDir, id);
    },
  };
}

/** The agent folder of `id`: in the plugin's `agentsDir` for its own, else core's. */
export function agentDirOf(
  agentsDir: string,
  id: string,
  scope?: PluginScope,
): string {
  const own = scope && localName(scope.id, id);
  if (scope && own === undefined) return join(scope.coreAgentsDir, id);
  return join(agentsDir, own ?? id);
}
