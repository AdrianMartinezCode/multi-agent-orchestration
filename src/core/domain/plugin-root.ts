// The three roots of a plugin (ADR 0154, decision 2). Every place that needs a
// folder above `agents/` reads one named root from here instead of calling
// `dirname` itself, so a second plugin can give each its own.
import { dirname, resolve } from "node:path";

/**
 * Where a plugin's things live. `definitionsDir` holds `agents/`, `teams/`,
 * `workflows/` and `shared/`; `repoDir` is what workspaces are relative to;
 * `serverRoot` is this server's `data/`, `rules/`, `config/` and `user/`.
 * For core all three are the project root.
 */
export type PluginRoot = {
  readonly definitionsDir: string;
  readonly repoDir: string;
  readonly serverRoot: string;
  /**
   * The hash of the plugin's code the human trusted (ADR 0154); none means
   * untrusted. The registry gives it (E2); core's code needs no trust.
   */
  readonly trustedHash?: string;
};

/**
 * The plugin roots a server loads: a fixed list, or a function read on every
 * load so a registry change applies at once (ADR 0154).
 */
export type PluginRoots = readonly PluginRoot[] | (() => readonly PluginRoot[]);

/** The roots now. */
export const rootsNow = (roots: PluginRoots): readonly PluginRoot[] =>
  typeof roots === "function" ? roots() : roots;

/** The roots of core, the project whose agents are in `agentsDir`. */
export function corePluginRoot(agentsDir: string): PluginRoot {
  const root = dirname(resolve(agentsDir));
  return { definitionsDir: root, repoDir: root, serverRoot: root };
}

/**
 * The roots of the plugin an agent folder belongs to. Right for core agents
 * only: a plugin's agent must be given its plugin's roots instead.
 */
export function pluginRootOfAgent(agentDir: string): PluginRoot {
  return corePluginRoot(agentsDirOf(agentDir));
}

/**
 * The agents folder an agent folder is in, whatever it is named (`--agents
 * ./crew`): the folder itself, not `<definitionsDir>/agents`.
 */
export function agentsDirOf(agentDir: string): string {
  return dirname(resolve(agentDir));
}
