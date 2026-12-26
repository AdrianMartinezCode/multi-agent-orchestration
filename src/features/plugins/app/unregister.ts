import { emitCancelled } from "../../../core/app/dismiss.ts";
import { applyTaskOps } from "../../../core/app/tasks.ts";
import { isFinal } from "../../../core/domain/task.ts";
import { PluginError } from "../domain/plugin.ts";
import { entryOf, type PluginsDeps } from "./deps.ts";

/** The error of a task cancelled by a removal, and of its subtasks. */
export const PLUGIN_REMOVED = "plugin removed";

/**
 * Forgets the plugin (ADR 0154, decision 6). Its repo and the memory notes of
 * its agents stay. While an agent of the plugin has an open task it refuses,
 * naming the tasks, unless `force`: then those tasks and their subtasks are
 * cancelled with reason `plugin removed`.
 */
export function unregister(
  deps: PluginsDeps,
  id: string,
  opts: { force?: boolean },
): { id: string; cancelled: string[] } {
  entryOf(deps, id);
  const { store } = deps.tasks;
  const open = store.tasks
    .list({ limit: 1_000_000 })
    .filter((t) => t.agent.startsWith(`${id}.`) && !isFinal(t.state))
    .map((t) => t.id);
  if (open.length > 0 && !opts.force) {
    throw new PluginError(
      "open_tasks",
      `plugin '${id}' has open tasks: ${open.join(", ")}. Wait for them, or remove with --force to cancel them`,
      open,
    );
  }
  const { queued, cancelled } = store.transaction(() =>
    applyTaskOps(
      store,
      open.map((taskId) => ({
        op: "cancel" as const,
        taskId,
        by: "human" as const,
        reason: PLUGIN_REMOVED,
      })),
    ),
  );
  emitCancelled(deps.tasks, cancelled);
  for (const message of queued) {
    deps.tasks.events?.emit({ type: "message_queued", message });
  }
  deps.registry.write(deps.registry.read().filter((e) => e.id !== id));
  return { id, cancelled: open };
}
