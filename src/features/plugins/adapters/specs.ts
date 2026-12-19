// The name, text and arguments of the plugin tools that outside sessions
// (`mcp.ts`) and agents with `manages_plugins` (`tools.ts`, ADR 0160) both
// have. A leaf module, so neither imports the other at load time.

export type ToolText = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export const PLUGIN_FORMAT_SPEC: ToolText = {
  name: "plugin_format",
  description:
    "Returns how to write a project plugin: the .agentbus/ layout, the plugin.md manifest fields, what makes a plugin fail to load, the limits on an outside agent's frontmatter, and the catalogue of rules a plugin may assign. Use it before writing or editing a plugin by hand, to learn what is allowed.",
  inputSchema: { type: "object", properties: {} },
};

export const SCAFFOLD_PLUGIN_SPEC: ToolText = {
  name: "scaffold_plugin",
  description:
    "Returns the starting files of a plugin for a repo, with absolute paths and their text, and which of them already exist. It writes nothing: you write the files, then call validate_plugin. Use it to start agents for a repo that has none; to extend a plugin that exists, edit its files and call validate_plugin.",
  inputSchema: {
    type: "object",
    properties: {
      repo: {
        type: "string",
        description: "Absolute path of the project's git repo",
      },
      id: {
        type: "string",
        description:
          "The plugin id: 1 to 32 characters of a-z, 0-9 and -, such as the project's name. Prefix of its agents (audio gives audio.mixer)",
      },
      agents: {
        type: "array",
        items: { type: "string" },
        description:
          "Agent names to create, the first leading the team (default: one agent named assistant)",
      },
    },
    required: ["repo", "id"],
  },
};

export const VALIDATE_PLUGIN_SPEC: ToolText = {
  name: "validate_plugin",
  description:
    "Loads a plugin and reports its agents, every load error by file and field, and warnings (a plugin agent that a core agent could do the work of, as a sentence; a warning never blocks registering), without registering anything. Use it after any edit to a plugin and before register_plugin, or when an agent of a plugin behaves unexpectedly. Give the repo's path, or the id of a registered plugin.",
  inputSchema: {
    type: "object",
    properties: {
      repo: { type: "string", description: "Absolute path of the repo" },
      id: { type: "string", description: "Id of a registered plugin" },
    },
  },
};

export const LIST_PLUGINS_SPEC: ToolText = {
  name: "list_plugins",
  description:
    "Lists the repos whose agents this server loads: each plugin's id, path, enabled state, trust (none, current or stale), agents and load errors. Use it to see what is loaded, to find the id for unregister_plugin, or to check a plugin after register_plugin.",
  inputSchema: { type: "object", properties: {} },
};
