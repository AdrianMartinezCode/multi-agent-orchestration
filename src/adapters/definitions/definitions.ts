import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import {
  corePluginRoot,
  type PluginRoot,
} from "../../core/domain/plugin-root.ts";
import type { TeamLoad } from "../../core/domain/team.ts";
import type { Definitions } from "../../ports/definitions.ts";
import { FsAgent, loadAllSpecs } from "./agents.ts";
import { loadPlugins } from "./plugins.ts";
import { loadTeams, teamSource } from "./teams.ts";
import { listWorkflows } from "./workflow-listing.ts";
import {
  loadWorkflow,
  readWorkflowFile,
  workflowAt,
  workflowSteps,
} from "./workflows.ts";

/**
 * The definitions of the project whose agents are in `agentsDir`, read from its
 * folders, plus those of every plugin root in `pluginRoots` (ADR 0154). The
 * list is read on every call, so a root added to it applies on the next one.
 */
export function fsDefinitions(
  agentsDir: string,
  pluginRoots: readonly PluginRoot[] = [],
): Definitions {
  const core = teamSource(agentsDir);
  /** Core's agents folder, then each loaded plugin's. */
  const folders = (): { agentsDir: string; root?: PluginRoot }[] => [
    { agentsDir },
    ...loadPlugins(pluginRoots).plugins.map((p) => ({
      agentsDir: p.agentsDir,
      root: p.root,
    })),
  ];
  /** The agents folder `agent:` keys of a workflow folder check against: its plugin's, else `fallback` (core's). */
  const agentsDirOf = (workflowDir: string, fallback = agentsDir): string => {
    const at = resolve(workflowDir);
    const owner = loadPlugins(pluginRoots).plugins.find((p) => {
      const rel = relative(resolve(p.root.definitionsDir), at);
      return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
    });
    return owner ? owner.agentsDir : fallback;
  };
  return {
    agentsDir,
    root: corePluginRoot(agentsDir),
    teamsDir: core.teamsDir,
    teams: (): TeamLoad => {
      const loads = [
        core.teams(),
        ...loadPlugins(pluginRoots).plugins.map((p) => loadTeams(p.agentsDir)),
      ];
      return {
        teams: loads.flatMap((l) => l.teams),
        errors: loads.flatMap((l) => l.errors),
      };
    },
    plugins: () => loadPlugins(pluginRoots),
    hasAgent: (id) =>
      /^[\w-]+$/.test(id) &&
      folders().some((f) => existsSync(join(f.agentsDir, id, "agent.md"))),
    spec: (id) => {
      const found = /^[\w-]+$/.test(id)
        ? folders().find((f) => existsSync(join(f.agentsDir, id, "agent.md")))
        : undefined;
      if (!found) return null;
      try {
        return new FsAgent({
          dir: join(found.agentsDir, id),
          ...(found.root && { root: found.root }),
        }).load();
      } catch {
        return null;
      }
    },
    specs: () => loadAllSpecs(agentsDir, pluginRoots),
    workflows: () => {
      const listings = folders().map((f) => listWorkflows(f.agentsDir));
      return {
        workflows: listings.flatMap((l) => l.workflows),
        errors: listings.flatMap((l) => l.errors),
        unresolved: listings.flatMap((l) => l.unresolved),
      };
    },
    workflow: (dir) => loadWorkflow(dir, 1, agentsDirOf(dir)),
    workflowSteps: (dir) => workflowSteps(dir, agentsDirOf(dir)),
    workflowAt: (dir, path, root) =>
      workflowAt({ dir }, path, agentsDirOf(dir, root)),
    workflowFile: (wf, file) => readWorkflowFile(wf, file),
  };
}
