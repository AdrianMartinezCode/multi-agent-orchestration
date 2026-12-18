// The plugin tools an outside Claude session has on /mcp/external and through
// the stdio bridge (ADR 0154, decision 12; epic E3), each with a twin under
// `pnpm cli plugins`. Registering needs no confirmation on the page (decision 5).
// There is no tool for trust or untrust: pinning code stays a human act at the
// terminal, and `test/plugins-api.test.ts` checks that nothing here reaches it.
// The agents' own tools (ADR 0160) are in `tools.ts`.
import {
  type PluginsEnvSource,
  pluginsEnv,
} from "../../../core/app/plugins-env.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import type { ExternalPart, ExternalTool } from "../../types.ts";
import { unregister } from "../app/unregister.ts";
import { absolute, bad, refusing, text } from "./args.ts";
import {
  formatOp,
  listOp,
  type Registry,
  registerOp,
  registryOf,
  scaffoldOp,
  validateOp,
} from "./ops.ts";

/** The use cases' deps for this server's registry; a server without one (a sandbox) says so. */
const registryDeps = (deps: TaskServiceDeps) =>
  registryOf(pluginsEnv(deps as PluginsEnvSource))();
const registryFor =
  (deps: TaskServiceDeps): Registry =>
  () =>
    registryDeps(deps);

export const PLUGIN_FORMAT: ExternalTool = {
  name: "plugin_format",
  description:
    "Returns how to write a project plugin: the .agentbus/ layout, the plugin.md manifest fields, what makes a plugin fail to load, the limits on an outside agent's frontmatter, and the catalogue of rules a plugin may assign. Use it before writing or editing a plugin by hand, to learn what is allowed.",
  inputSchema: { type: "object", properties: {} },
  call: async () => formatOp(),
};

export const SCAFFOLD_PLUGIN: ExternalTool = {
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
  call: async (_deps, _caller, args) => scaffoldOp(args),
};

export const VALIDATE_PLUGIN: ExternalTool = {
  name: "validate_plugin",
  description:
    "Loads a plugin and reports its agents and every load error by file and field, without registering anything. Use it after any edit to a plugin and before register_plugin, or when an agent of a plugin behaves unexpectedly. Give the repo's path, or the id of a registered plugin.",
  inputSchema: {
    type: "object",
    properties: {
      repo: { type: "string", description: "Absolute path of the repo" },
      id: { type: "string", description: "Id of a registered plugin" },
    },
  },
  call: async (deps, _caller, args) => validateOp(args, registryFor(deps)),
};

const REGISTER_PLUGIN: ExternalTool = {
  name: "register_plugin",
  description:
    "Adds a repo's plugin to this server, so its agents appear in list_agents and take tasks without a restart. The repo must be a git repo under the human's home folder with a valid .agentbus/plugin.md. It is added untrusted: its agents' markdown works at once, workspaces are limited to the repo, and any agent.ts code stays off until the human runs `pnpm cli plugins trust <id>` (no tool does that). It needs no confirmation on the page. Use it once validate_plugin shows no errors.",
  inputSchema: {
    type: "object",
    properties: {
      repo: { type: "string", description: "Absolute path of the git repo" },
    },
    required: ["repo"],
  },
  call: async (deps, _caller, args) => {
    const plugin = registerOp(absolute(args, "repo"), registryFor(deps));
    return {
      plugin,
      next: `list_agents shows ${plugin.id}.<name> agents now; give one a task with create_task. Code (agent.ts) stays off until the human runs: pnpm cli plugins trust ${plugin.id}`,
    };
  },
};

const UNREGISTER_PLUGIN: ExternalTool = {
  name: "unregister_plugin",
  description:
    "Removes a plugin from this server, so its agents disappear from list_agents. The repo and the agents' memory notes stay. If its agents have open tasks it refuses and names them; force cancels those tasks and their subtasks. Use it to remove a repo's agents.",
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", description: "The plugin id, from list_plugins" },
      force: {
        type: "boolean",
        description: "Cancel the plugin's open tasks too (default false)",
      },
    },
    required: ["id"],
  },
  call: async (deps, _caller, args) => {
    const { force } = args;
    if (force !== undefined && typeof force !== "boolean") {
      bad("force must be true or false");
    }
    return refusing(() =>
      unregister(registryDeps(deps), text(args, "id"), {
        force: force === true,
      }),
    );
  },
};

export const LIST_PLUGINS: ExternalTool = {
  name: "list_plugins",
  description:
    "Lists the repos whose agents this server loads: each plugin's id, path, enabled state, trust (none, current or stale), agents and load errors. Use it to see what is loaded, to find the id for unregister_plugin, or to check a plugin after register_plugin.",
  inputSchema: { type: "object", properties: {} },
  call: async (deps) => listOp(registryFor(deps)),
};

export const PLUGINS_EXTERNAL: ExternalPart = {
  tools: [
    PLUGIN_FORMAT,
    SCAFFOLD_PLUGIN,
    VALIDATE_PLUGIN,
    REGISTER_PLUGIN,
    UNREGISTER_PLUGIN,
    LIST_PLUGINS,
  ],
};
