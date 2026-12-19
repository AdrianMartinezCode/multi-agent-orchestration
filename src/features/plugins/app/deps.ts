import type { CancelRegistry } from "../../../core/app/cancel.ts";
import type { TaskOpsStore } from "../../../core/app/tasks.ts";
import type { Clock } from "../../../ports/clock.ts";
import type { EventPublisher } from "../../../ports/events.ts";
import { type PluginEntry, PluginError } from "../domain/plugin.ts";
import type { PluginRegistry } from "../ports/registry.ts";
import type { PluginSource } from "../ports/source.ts";

/** What every use case of the plugins feature reads and writes. */
export type PluginsDeps = {
  registry: PluginRegistry;
  source: PluginSource;
  clock: Clock;
  /** This server's root: where `data/`, `rules/` and `config/` are (ADR 0154, decision 2). */
  serverRoot: string;
  /** The ids of the core agents, for the overlap warning of `validate` (ADR 0164). */
  coreAgents: () => string[];
  /** The tasks `unregister` looks at and cancels. */
  tasks: {
    store: TaskOpsStore;
    events?: EventPublisher;
    cancels?: CancelRegistry;
  };
};

/** The entry with `id`, or a refusal. */
export function entryOf(deps: PluginsDeps, id: string): PluginEntry {
  const entry = deps.registry.read().find((e) => e.id === id);
  if (!entry) throw new PluginError("unknown_plugin", `no plugin '${id}'`);
  return entry;
}

/** Replaces the entry with `entry.id`, keeping the others; returns it. */
export function replaceEntry(
  deps: PluginsDeps,
  entry: PluginEntry,
): PluginEntry {
  deps.registry.write(
    deps.registry.read().map((e) => (e.id === entry.id ? entry : e)),
  );
  return entry;
}
