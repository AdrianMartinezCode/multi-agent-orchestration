import { PluginError } from "../domain/plugin.ts";
import { entryOf, type PluginsDeps, replaceEntry } from "./deps.ts";

/**
 * Pins the hash of the plugin's code (ADR 0154, decision 9) and returns what it
 * covers, for the CLI to print. Not reachable from any HTTP route or agentbus
 * tool: only the CLI calls it.
 */
export function trust(
  deps: PluginsDeps,
  id: string,
): { id: string; files: string[]; hash: string } {
  const entry = entryOf(deps, id);
  if (!deps.source.exists(entry.path)) {
    throw new PluginError(
      "broken",
      `plugin '${id}' is broken: ${entry.path} does not exist`,
    );
  }
  const pinned = deps.source.pinned(entry.path);
  replaceEntry(deps, { ...entry, trustedHash: pinned.hash });
  return { id, files: pinned.files, hash: pinned.hash };
}

/** Forgets the pinned hash: the plugin's code stays off until trusted again. */
export function untrust(deps: PluginsDeps, id: string): void {
  replaceEntry(deps, { ...entryOf(deps, id), trustedHash: "" });
}
