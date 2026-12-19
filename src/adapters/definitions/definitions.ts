import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type PluginScope, qualified } from "../../core/domain/plugin-ids.ts";
import type { LoadedPlugin } from "../../core/domain/plugin-manifest.ts";
import {
  corePluginRoot,
  type PluginRoots,
} from "../../core/domain/plugin-root.ts";
import type { TeamLoad } from "../../core/domain/team.ts";
import type { Definitions } from "../../ports/definitions.ts";
import { scopeOf } from "./agent-names.ts";
import { FsAgent, loadAllSpecs, specsAt } from "./agents.ts";
import { loadPlugins } from "./plugins.ts";
import { loadTeams, teamSource } from "./teams.ts";
import { listWorkflows } from "./workflow-listing.ts";
import {
  loadWorkflow,
  readWorkflowFile,
  workflowAt,
  workflowSteps,
} from "./workflows.ts";

/** An agent id: a folder name, or `<plugin>.<folder>` (ADR 0154). */
const AGENT_ID = qualified("[\\w-]+");

/**
 * The definitions of the project whose agents are in `agentsDir`, read from its
 * folders, plus those of every plugin root in `pluginRoots` (ADR 0154). The
 * list is read on every call, so a root added to it applies on the next one.
 */
export function fsDefinitions(
  agentsDir: string,
  pluginRoots: PluginRoots = [],
): Definitions {
  const core = teamSource(agentsDir);
  const plugins = (): LoadedPlugin[] => loadPlugins(pluginRoots).plugins;
  /** Core's agents folder, then each loaded plugin's. */
  const folders = (): {
    agentsDir: string;
    plugin?: LoadedPlugin;
    scope?: PluginScope;
  }[] => [
    { agentsDir },
    ...plugins().map((plugin) => ({
      agentsDir: plugin.agentsDir,
      plugin,
      scope: scopeOf(plugin, agentsDir),
    })),
  ];
  /** The agents folder and plugin a workflow folder belongs to: its plugin's, else `fallback` (core's). */
  const ownerOf = (
    workflowDir: string,
    fallback = agentsDir,
  ): { agentsDir: string; scope?: PluginScope } => {
    const at = resolve(workflowDir);
    const owner = plugins().find((p) => {
      const rel = relative(resolve(p.root.definitionsDir), at);
      return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
    });
    return owner
      ? { agentsDir: owner.agentsDir, scope: scopeOf(owner, agentsDir) }
      : { agentsDir: fallback };
  };
  /** Where agent `id` lives: bare ids are core's, `<plugin>.<name>` the plugin's. */
  const locate = (
    id: string,
  ):
    | { dir: string; plugin?: LoadedPlugin; scope?: PluginScope }
    | undefined => {
    if (!AGENT_ID.test(id)) return undefined;
    const dot = id.indexOf(".");
    if (dot < 0) {
      const dir = join(agentsDir, id);
      return existsSync(join(dir, "agent.md")) ? { dir } : undefined;
    }
    const owner = folders().find(
      (f) => f.plugin?.manifest.id === id.slice(0, dot),
    );
    if (!owner?.plugin || !owner.scope) return undefined;
    const dir = join(owner.agentsDir, id.slice(dot + 1));
    return existsSync(join(dir, "agent.md"))
      ? { dir, plugin: owner.plugin, scope: owner.scope }
      : undefined;
  };
  return {
    agentsDir,
    root: corePluginRoot(agentsDir),
    teamsDir: core.teamsDir,
    teams: (): TeamLoad => {
      const loads = [
        core.teams(),
        ...plugins().map((p) =>
          loadTeams(p.agentsDir, undefined, scopeOf(p, agentsDir)),
        ),
      ];
      return {
        teams: loads.flatMap((l) => l.teams),
        errors: loads.flatMap((l) => l.errors),
      };
    },
    plugins: () => loadPlugins(pluginRoots),
    hasAgent: (id) => locate(id) !== undefined,
    spec: (id) => {
      const found = locate(id);
      if (!found) return null;
      try {
        return new FsAgent({
          dir: found.dir,
          ...(found.plugin &&
            found.scope && { root: found.plugin.root, plugin: found.scope }),
        }).load();
      } catch {
        return null;
      }
    },
    specs: (workspace) => {
      const all = loadAllSpecs(agentsDir, pluginRoots);
      return workspace === undefined ? all : specsAt(all, workspace);
    },
    workflows: () => {
      const listings = folders().map((f) =>
        listWorkflows(f.agentsDir, f.scope),
      );
      return {
        workflows: listings.flatMap((l) => l.workflows),
        errors: listings.flatMap((l) => l.errors),
        unresolved: listings.flatMap((l) => l.unresolved),
      };
    },
    workflow: (dir) => {
      const o = ownerOf(dir);
      return loadWorkflow(dir, 1, o.agentsDir, o.scope);
    },
    workflowSteps: (dir) => {
      const o = ownerOf(dir);
      return workflowSteps(dir, o.agentsDir, o.scope);
    },
    workflowAt: (dir, path, root) => {
      const o = ownerOf(dir, root);
      return workflowAt({ dir }, path, o.agentsDir, o.scope);
    },
    workflowFile: (wf, file) => readWorkflowFile(wf, file),
  };
}
