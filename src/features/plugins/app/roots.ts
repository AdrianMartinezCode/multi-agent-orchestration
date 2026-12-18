import type { PluginRoot } from "../../../core/domain/plugin-root.ts";
import { definitionsDirOf, type PluginEntry } from "../domain/plugin.ts";
import type { PluginsDeps } from "./deps.ts";

/** Why the entry loads nothing (its repo moved or lost its plugin.md), or null. */
export function brokenReason(
  deps: Pick<PluginsDeps, "source">,
  entry: PluginEntry,
): string | null {
  if (!deps.source.exists(entry.path)) {
    return `repo not found at ${entry.path}`;
  }
  const manifest = `${definitionsDirOf(entry.path)}/plugin.md`;
  return deps.source.exists(manifest) ? null : `${manifest} not found`;
}

/**
 * The roots the stack loads: every enabled plugin that is not broken, with the
 * hash the human trusted (E1b reads it as `trustedHash`). Read on every load.
 */
export function loadableRoots(
  deps: Pick<PluginsDeps, "registry" | "source" | "serverRoot">,
): PluginRoot[] {
  return deps.registry
    .read()
    .filter((e) => e.enabled && brokenReason(deps, e) === null)
    .map((e) => ({
      definitionsDir: definitionsDirOf(e.path),
      repoDir: e.path,
      serverRoot: deps.serverRoot,
      ...(e.trustedHash && { trustedHash: e.trustedHash }),
    }));
}
