// Builds the use cases' deps from a server's files: the registry next to the
// database, the repos on disk, the human's home folder (ADR 0154).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { systemClock } from "../../../adapters/system/clock.ts";
import type { CancelRegistry } from "../../../core/app/cancel.ts";
import type { TaskOpsStore } from "../../../core/app/tasks.ts";
import type { PluginRoot } from "../../../core/domain/plugin-root.ts";
import type { Clock } from "../../../ports/clock.ts";
import type { EventPublisher } from "../../../ports/events.ts";
import type { PluginsDeps } from "../app/deps.ts";
import { loadableRoots } from "../app/roots.ts";
import type { PluginRegistry } from "../ports/registry.ts";
import { DiskPluginSource } from "./disk-source.ts";
import { EmittingRegistry } from "./emitting-registry.ts";
import { FilePluginRegistry } from "./file-registry.ts";

/**
 * Where a server keeps its registry: `plugins.json` beside its database, so
 * `data/agents.db` has `data/plugins.json` and a sandbox's own database has
 * its own, empty one.
 */
export const registryFileFor = (db: string | undefined): string =>
  join(dirname(db ?? join("data", "agents.db")), "plugins.json");

/** The repos on disk and the human's home folder, for use cases that need no registry. */
export const diskSource = (): DiskPluginSource =>
  // `os.homedir()` reads $HOME on each call, so a test points it at a temp folder.
  new DiskPluginSource({ home: homedir() });

/** The core agents: each folder of this server's `agents/` that has an `agent.md` (ADR 0164). */
function coreAgentIds(agentsDir: string): string[] {
  try {
    return readdirSync(agentsDir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() && existsSync(join(agentsDir, e.name, "agent.md")),
      )
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

export function pluginsDeps(opts: {
  file: string;
  serverRoot: string;
  store: TaskOpsStore;
  clock?: Clock;
  /** Set where the server's event bus is; the CLI has none and the server polls the file instead. */
  events?: EventPublisher;
  cancels?: CancelRegistry;
}): PluginsDeps {
  const file: PluginRegistry = new FilePluginRegistry(opts.file);
  return {
    registry: opts.events ? new EmittingRegistry(file, opts.events) : file,
    source: diskSource(),
    clock: opts.clock ?? systemClock,
    serverRoot: opts.serverRoot,
    coreAgents: () => coreAgentIds(join(opts.serverRoot, "agents")),
    tasks: {
      store: opts.store,
      ...(opts.events && { events: opts.events }),
      ...(opts.cancels && { cancels: opts.cancels }),
    },
  };
}

/**
 * The registry's loadable plugin roots, read once, for read-only commands that
 * have no server (`pnpm cli gate explain`): the same roots `serve` loads.
 */
export const registeredRoots = (
  file: string,
  serverRoot: string,
): readonly PluginRoot[] =>
  loadableRoots({
    registry: new FilePluginRegistry(file),
    source: diskSource(),
    serverRoot,
  });
