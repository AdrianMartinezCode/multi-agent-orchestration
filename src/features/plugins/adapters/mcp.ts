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
import {
  LIST_PLUGINS_SPEC,
  PLUGIN_FORMAT_SPEC,
  SCAFFOLD_PLUGIN_SPEC,
  VALIDATE_PLUGIN_SPEC,
} from "./specs.ts";

/** The use cases' deps for this server's registry; a server without one (a sandbox) says so. */
const registryDeps = (deps: TaskServiceDeps) =>
  registryOf(pluginsEnv(deps as PluginsEnvSource))();
const registryFor =
  (deps: TaskServiceDeps): Registry =>
  () =>
    registryDeps(deps);

const PLUGIN_FORMAT: ExternalTool = {
  ...PLUGIN_FORMAT_SPEC,
  call: async () => formatOp(),
};

const SCAFFOLD_PLUGIN: ExternalTool = {
  ...SCAFFOLD_PLUGIN_SPEC,
  call: async (_deps, _caller, args) => scaffoldOp(args),
};

const VALIDATE_PLUGIN: ExternalTool = {
  ...VALIDATE_PLUGIN_SPEC,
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

const LIST_PLUGINS: ExternalTool = {
  ...LIST_PLUGINS_SPEC,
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
