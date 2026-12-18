// The memory overview for the agents folder and the tasks the server knows
// (ADR 0151); shared by `GET /api/memory` and `pnpm cli memory --projects`.
import { resolve } from "node:path";
import {
  loadAgents,
  loadSpecs,
  pluginAgents,
} from "../../../adapters/definitions/agents.ts";
import { defaultMemoryRoot } from "../../../adapters/definitions/memory-root.ts";
import type { LoadedPlugin } from "../../../core/domain/plugin-manifest.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import { knownRepos } from "../app/import.ts";
import { type MemoryOverview, memoryOverview } from "../app/overview.ts";

export function loadOverview(
  agentsDir: string,
  memoryRoot: string | undefined,
  store: Pick<Repositories, "tasks">,
  /** Loaded plugins: their agents' notes show under their qualified ids (ADR 0158). */
  plugins: LoadedPlugin[] = [],
): MemoryOverview {
  return memoryOverview({
    root: resolve(memoryRoot ?? defaultMemoryRoot()),
    agents: [
      ...loadAgents(agentsDir, memoryRoot),
      ...pluginAgents(plugins, agentsDir, memoryRoot),
    ].map((a) => ({
      id: a.id,
      dir: a.dir,
    })),
    repos: knownRepos(store, loadSpecs(agentsDir, memoryRoot)),
  });
}
