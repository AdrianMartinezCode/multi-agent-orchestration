import { resolve } from "node:path";
import { PluginError, type PluginIssue, type Trust } from "../domain/plugin.ts";
import type { PluginsDeps } from "./deps.ts";

export type Validation = {
  /** The manifest's id, null when plugin.md does not load. */
  id: string | null;
  path: string;
  agents: string[];
  errors: PluginIssue[];
  trust: Trust;
};

/**
 * What loading the plugin of a registered id or a repo path would say, without
 * registering anything. Code the human has not trusted shows as an error, as it
 * does once registered.
 */
export function validate(deps: PluginsDeps, target: string): Validation {
  const entry = deps.registry.read().find((e) => e.id === target);
  const path = entry?.path ?? resolve(target);
  if (!entry && !deps.source.exists(path)) {
    throw new PluginError(
      "unknown_plugin",
      `'${target}' is neither a registered plugin nor a folder`,
    );
  }
  const trustedHash = entry?.trustedHash ?? "";
  const found = deps.source.inspect(path, deps.serverRoot, trustedHash);
  return {
    id: found.manifest?.id ?? null,
    path,
    agents: found.agents,
    errors: found.errors,
    trust: deps.source.exists(path)
      ? deps.source.trustOf(path, trustedHash)
      : "none",
  };
}
