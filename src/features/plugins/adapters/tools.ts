// The plugin tools of an agent with `manages_plugins: true` (ADR 0160): the
// reads are allowed and `register_plugin` asks at the gate. There is no tool to
// unregister or to trust, and `register_plugin` takes only the task's workspace,
// so a worktree is never registered. They work on the registry the context
// carries (`ctx.plugins`) and call the same use cases as the outside tools.
//
// They are in `adapters/` and not `app/` because the registry's files are
// built there (`wiring.ts`), and an `app/` file may not import its own adapters.
import { resolve } from "node:path";
import { TaskError } from "../../../core/app/task-service.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import { managesPlugins } from "../app/field.ts";
import { absolute } from "./args.ts";
import {
  formatOp,
  listOp,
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

/** One call of a plugin tool. */
export type PluginAction = {
  kind: "plugins";
  op:
    | "plugin_format"
    | "scaffold_plugin"
    | "validate_plugin"
    | "list_plugins"
    | "register_plugin";
  args: Record<string, unknown>;
};

const asFeature = (a: PluginAction) => a as unknown as FeatureAction;
const asPlugin = (a: FeatureAction) => a as unknown as PluginAction;

const REGISTER_PLUGIN_SPEC = {
  description:
    "Adds this task's workspace repo to the server, so its plugin's agents appear in list_agents. Always waits for the human's approval. It takes only the workspace of your task, not a worktree, and it is added untrusted: no tool pins its agent.ts code. Use it once validate_plugin shows no errors.",
  inputSchema: {
    type: "object",
    properties: {
      repo: {
        type: "string",
        description: "Absolute path of the task's workspace repo",
      },
    },
    required: ["repo"],
  },
};

const specs = [
  PLUGIN_FORMAT_SPEC,
  SCAFFOLD_PLUGIN_SPEC,
  VALIDATE_PLUGIN_SPEC,
  { name: "register_plugin", ...REGISTER_PLUGIN_SPEC },
  LIST_PLUGINS_SPEC,
];

function toPluginAction(
  name: PluginAction["op"],
  args: Record<string, unknown>,
): { action: FeatureAction } | { error: string } {
  if (name === "register_plugin") {
    try {
      absolute(args, "repo");
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
  return { action: asFeature({ kind: "plugins", op: name, args }) };
}

export const PLUGINS_TOOLS: FeatureTool[] = specs.map((t) => ({
  name: t.name,
  kind: "plugins",
  description: t.description,
  inputSchema: t.inputSchema,
  offered: managesPlugins,
  toAction: (call) =>
    toPluginAction(call.name as PluginAction["op"], call.args),
  // `plugin_read(Op)` for the reads, `register_plugin(Repo)` for the one that asks.
  term(action) {
    const a = asPlugin(action);
    return a.op === "register_plugin"
      ? ["register_plugin", String(a.args.repo)]
      : ["plugin_read", a.op];
  },
  // Only the task's own workspace: a worktree path is refused here, before the gate.
  prepare(action, ctx) {
    const a = asPlugin(action);
    if (a.op !== "register_plugin") return { action };
    const workspace = ctx.task?.workspace;
    if (workspace === undefined) {
      return {
        error:
          "register_plugin needs this task's workspace, and this task has none",
      };
    }
    if (resolve(String(a.args.repo)) !== resolve(workspace)) {
      return {
        error: `register_plugin takes only this task's workspace (${workspace}), not '${String(a.args.repo)}'`,
      };
    }
    return { action };
  },
  execute(action, ctx) {
    const a = asPlugin(action);
    const registry = registryOf(ctx.plugins);
    try {
      switch (a.op) {
        case "plugin_format":
          return JSON.stringify(formatOp());
        case "scaffold_plugin":
          return JSON.stringify(scaffoldOp(a.args));
        case "validate_plugin":
          return JSON.stringify(validateOp(a.args, registry));
        case "list_plugins":
          return JSON.stringify(listOp(registry));
        case "register_plugin": {
          const plugin = registerOp(String(a.args.repo), registry);
          return JSON.stringify({
            plugin,
            next: `list_plugins shows ${plugin.id}; its agents are ${plugin.id}.<name>. Code (agent.ts) stays off until the human runs: pnpm cli plugins trust ${plugin.id}`,
          });
        }
      }
    } catch (e) {
      if (e instanceof TaskError) return `error: ${e.message}`;
      throw e;
    }
  },
}));
