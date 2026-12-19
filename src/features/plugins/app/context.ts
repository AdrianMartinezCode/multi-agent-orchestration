// The `## This workspace's plugin` section of a core agent's context (ADR 0163,
// 0132): the agents of the plugin whose repo the current task works in. A
// plugin's own agent, a task outside any plugin's repo, or no task show nothing.
import { actingWorkspace } from "../../../core/app/task-guards.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { TurnContext } from "../../types.ts";

const LEAD_HINT =
  "You may hand a step to one of them when it fits better than a team member.";

/** The section for the plugins that hold this turn's workspace, or "". */
export function pluginAgentsContext(
  spec: AgentSpec,
  turn: TurnContext,
): string {
  if (spec.plugin || !turn.store || turn.thread === null) return "";
  const workspace = actingWorkspace(turn.store, turn.thread, spec);
  const agents = workspace ? turn.pluginAgentsOf(workspace) : null;
  if (!agents?.length) return "";
  // One section per plugin: an agent id is `<plugin>.<agent>`.
  const byPlugin = new Map<string, typeof agents>();
  for (const a of agents) {
    const id = a.id.slice(0, a.id.indexOf("."));
    byPlugin.set(id, [...(byPlugin.get(id) ?? []), a]);
  }
  return [...byPlugin]
    .map(([id, list]) =>
      [
        `## This workspace's plugin: ${id}`,
        ...list.map((a) => `- \`${a.id}\`: ${a.description}`),
        ...(spec.teamRole === "lead" ? [LEAD_HINT] : []),
      ].join("\n"),
    )
    .join("\n\n");
}
