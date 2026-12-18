// What the plugin tools read from a call's context (ADR 0160): the registry's
// inputs and the task of the trigger's thread. One builder for the external
// server, native and code turns and the agentbus endpoint.
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { PluginsEnv, TaskContext } from "./act.ts";
import type { CancelRegistry } from "./cancel.ts";
import type { TaskOpsStore } from "./tasks.ts";

/** What a server has that the registry's inputs come from. */
export type PluginsEnvSource = {
  pluginsFile?: string | undefined;
  definitions: Definitions;
  store: TaskOpsStore;
  clock: Clock;
  events?: EventPublisher | undefined;
  cancels?: CancelRegistry | undefined;
};

/** The registry's inputs, or undefined on a server with no registry file. */
export function pluginsEnv(from: PluginsEnvSource): PluginsEnv | undefined {
  if (from.pluginsFile === undefined) return undefined;
  return {
    file: from.pluginsFile,
    serverRoot: from.definitions.root.serverRoot,
    store: from.store,
    clock: from.clock,
    ...(from.events && { events: from.events }),
    ...(from.cancels && { cancels: from.cancels }),
  };
}

/** The task whose thread this is (`task:<id>`), with the workspace stored at create time. */
export function taskOfThread(
  store: Pick<TaskOpsStore, "tasks">,
  thread: string,
): TaskContext | undefined {
  if (!thread.startsWith("task:")) return undefined;
  const task = store.tasks.get(thread.slice("task:".length));
  if (!task) return undefined;
  return {
    id: task.id,
    ...(task.workspace && { workspace: task.workspace }),
  };
}
