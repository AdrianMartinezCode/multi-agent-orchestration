import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Fact, FieldSpec } from "../../types.ts";

/** Gets the plugin tools: it sets up a project plugin in a repo (ADR 0160). Core agents only. */
export const MANAGES_PLUGINS: FieldSpec = {
  key: "manages_plugins",
  type: "boolean",
  specKey: "managesPlugins",
};

/** A spec with the key this feature sets. */
export type PluginsSpec = AgentSpec & { managesPlugins?: boolean };

/** Whether the agent has `manages_plugins: true`. */
export const managesPlugins = (spec: AgentSpec): boolean =>
  (spec as PluginsSpec).managesPlugins === true;

/** `manages_plugins(Agent)` for an agent with the key set to true. */
export const pluginsFacts = (spec: AgentSpec): Fact[] =>
  managesPlugins(spec) ? [{ name: "manages_plugins", args: [spec.id] }] : [];
