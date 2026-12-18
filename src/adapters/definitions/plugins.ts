// The plugins a server loads, from its plugin roots (ADR 0154): a fixed list,
// or the registry's loadable roots read on every call.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import { within } from "../../core/domain/plugin-code.ts";
import type { PluginLoad } from "../../core/domain/plugin-manifest.ts";
import { type PluginRoots, rootsNow } from "../../core/domain/plugin-root.ts";
import { plFiles } from "./plugin-code.ts";
import { readPluginManifest } from "./plugin-manifest.ts";

/** Throws when `dir` exists but is not a folder that can be listed. */
function mustBeFolder(dir: string): void {
  if (!existsSync(dir)) return;
  try {
    readdirSync(dir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new AgentConfigError(
      dir,
      null,
      code === "ENOTDIR"
        ? "must be a folder, not a file"
        : `cannot be read as a folder: ${(err as Error).message}`,
    );
  }
}

/** Every root whose manifest loads, in order; a bad or duplicate one is an error and leaves the others loading. */
export function loadPlugins(roots: PluginRoots): PluginLoad {
  const load: PluginLoad = { plugins: [], errors: [] };
  for (const root of rootsNow(roots)) {
    try {
      const manifest = readPluginManifest(root.definitionsDir);
      if (load.plugins.some((p) => p.manifest.id === manifest.id)) {
        throw new AgentConfigError(
          join(root.definitionsDir, "plugin.md"),
          "id",
          `duplicate plugin id '${manifest.id}'`,
        );
      }
      // `agents/` and `workflows/` are optional, but a file there, or one that cannot be read, is this plugin's error.
      for (const name of ["agents", "workflows"]) {
        mustBeFolder(join(root.definitionsDir, name));
      }
      // A .pl file in an agent's folder is that agent's error; anywhere else it is the plugin's.
      const agents = join(root.definitionsDir, "agents");
      const stray = plFiles(root.definitionsDir).find(
        (f) => !within(agents, f),
      );
      if (stray) {
        throw new AgentConfigError(
          stray,
          null,
          `a .pl file is not allowed in plugin '${manifest.id}': its rules are declared in plugin.md, team.md and agent.md`,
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
