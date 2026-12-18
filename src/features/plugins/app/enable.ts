import type { PluginEntry } from "../domain/plugin.ts";
import { entryOf, type PluginsDeps, replaceEntry } from "./deps.ts";

const setEnabled = (
  deps: PluginsDeps,
  id: string,
  enabled: boolean,
): PluginEntry => replaceEntry(deps, { ...entryOf(deps, id), enabled });

/** Loads the plugin again; its trust is untouched. */
export const enable = (deps: PluginsDeps, id: string): PluginEntry =>
  setEnabled(deps, id, true);

/** Stops loading the plugin without forgetting it. */
export const disable = (deps: PluginsDeps, id: string): PluginEntry =>
  setEnabled(deps, id, false);
