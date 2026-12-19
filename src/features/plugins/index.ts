// Project plugins (ADR 0154, epics E2 and E3): the registry `data/plugins.json`
// and its use cases in `app/` (register, unregister, enable, disable, trust,
// untrust, list, validate, plus format and scaffold). Reached from `pnpm cli
// plugins ...` (the only way to trust a plugin), `GET /api/plugins` (read-only)
// and six agentbus tools for outside sessions: plugin_format, scaffold_plugin,
// validate_plugin, register_plugin, unregister_plugin, list_plugins. There is
// no tool or route for trust. An agent with `manages_plugins: true` has five of
// them, with `register_plugin` asking (ADR 0160).
import { defineFeature } from "../adapter-types.ts";
import { PLUGINS_CLI } from "./adapters/cli.ts";
import { PLUGINS_EXTERNAL } from "./adapters/mcp.ts";
import { pluginsRoutes } from "./adapters/route.ts";
import { PLUGINS_TOOLS } from "./adapters/tools.ts";
import { pluginAgentsContext } from "./app/context.ts";
import { MANAGES_PLUGINS, pluginsFacts } from "./app/field.ts";

export const plugins = defineFeature({
  id: "plugins",
  // A core agent sees the agents of the plugin its task's repo holds (ADR 0163).
  context: pluginAgentsContext,
  tools: PLUGINS_TOOLS,
  frontmatter: [MANAGES_PLUGINS],
  facts: pluginsFacts,
  factNames: ["manages_plugins"],
  cli: PLUGINS_CLI,
  routes: pluginsRoutes,
  external: PLUGINS_EXTERNAL,
});
