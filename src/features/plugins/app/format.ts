import { type FormatSection, PLUGIN_FORMAT } from "../domain/format.ts";
import type { PluginsDeps } from "./deps.ts";

/** What `plugin_format` and `plugins format --json` return. */
export type PluginFormat = FormatSection & {
  /** The rule catalogue: each rule a `rules:` entry may name, with its parameters and strengths. */
  rules: Record<string, unknown>;
};

/** How to write a plugin by hand: layout, manifest, load errors, limits and the rule catalogue. */
export function pluginFormat(deps: Pick<PluginsDeps, "source">): PluginFormat {
  return { ...PLUGIN_FORMAT, rules: deps.source.catalogue() };
}
