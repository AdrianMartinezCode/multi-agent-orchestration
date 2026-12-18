// How a plugin's things are named (ADR 0154): `<plugin>.<name>` for an agent, a
// team (`team:audio.dev`) and a workflow, bare names for core's. Pure: the
// loaders in adapters/definitions/ say which folders exist.
import type { AgentId } from "./types.ts";

/** The plugin an entity belongs to and where core's agents are, for short names to resolve against. */
export type PluginScope = {
  readonly id: string;
  /** Core's `agents/` folder: where a short name goes when the plugin has none. */
  readonly coreAgentsDir: string;
  /** The manifest's `workspaces`, relative to the plugin's repo. */
  readonly workspaces: readonly string[];
};

/** How a definitions file names agents: a short name means the plugin's first, then core's. */
export type AgentNames = {
  /** The full id `name` means in this file. */
  resolve(name: string): AgentId;
  /** Whether an agent with this full id exists. */
  has(id: AgentId): boolean;
};

/** `<name>`, or `<plugin>.<name>`, where a name matches `name` (a regex source). */
export function qualified(name: string): RegExp {
  return new RegExp(`^(?:[a-z0-9-]+\\.)?${name}$`);
}

/** `<plugin>.<name>`; bare without a plugin. */
export function qualify(plugin: string | undefined, name: string): string {
  return plugin === undefined ? name : `${plugin}.${name}`;
}

/** The name below `plugin` that `id` is, or undefined when `id` is not of that plugin. */
export function localName(plugin: string, id: string): string | undefined {
  return id.startsWith(`${plugin}.`) ? id.slice(plugin.length + 1) : undefined;
}

/** An entity's own name: `audio.dev` in plugin `audio` is `dev`; anything else is itself. */
export function folderName(plugin: string | undefined, id: string): string {
  return (plugin !== undefined && localName(plugin, id)) || id;
}
