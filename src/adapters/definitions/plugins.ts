// The plugins a server loads, from a list of plugin roots (ADR 0154). E2 fills
// the list from the registry; until then the stack is given it.
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginRoot } from "../../core/domain/plugin-root.ts";
import type { PluginManifest } from "../../core/domain/plugin-manifest.ts";
import { readPluginManifest } from "./plugin-manifest.ts";

export type LoadedPlugin = {
  readonly manifest: PluginManifest;
  readonly root: PluginRoot;
  /** `<definitionsDir>/agents`: a plugin's layout is fixed, unlike core's `--agents`. */
  readonly agentsDir: string;
};

export type PluginLoad = {
  plugins: LoadedPlugin[];
  errors: AgentConfigError[];
};

/** Every root whose manifest loads, in order; a bad or duplicate one is an error and leaves the others loading. */
export function loadPlugins(roots: readonly PluginRoot[]): PluginLoad {
  const load: PluginLoad = { plugins: [], errors: [] };
  for (const root of roots) {
    try {
      const manifest = readPluginManifest(root.definitionsDir);
      if (load.plugins.some((p) => p.manifest.id === manifest.id)) {
        throw new AgentConfigError(
          join(root.definitionsDir, "plugin.md"),
          "id",
          `duplicate plugin id '${manifest.id}'`,
        );
      }
      load.plugins.push({
        manifest,
        root,
        agentsDir: join(root.definitionsDir, "agents"),
      });
    } catch (err) {
      load.errors.push(
        err instanceof AgentConfigError
          ? err
          : new AgentConfigError(
              join(root.definitionsDir, "plugin.md"),
              null,
              (err as Error).message,
            ),
      );
    }
  }
  return load;
}
