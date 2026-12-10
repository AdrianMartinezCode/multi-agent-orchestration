import { planView } from "../adaptive/plan-view.ts";
import { type AdaptiveSettings, readAdaptive } from "../adaptive/settings.ts";
import { listWorkflows } from "../workflow-list.ts";
import { loadWorkflow } from "../workflow-load.ts";
import type { CommandContext } from "./commands.ts";

/**
 * Prints the stored plan of an adaptive workflow run (ADR 0120), as
 * `GET /api/tasks/:id/plan` returns it. False when the task has no plan.
 */
export function plan(ctx: CommandContext, taskId: string, json: boolean) {
  const stored = ctx.store.plans.get(taskId);
  if (!stored) return false;
  const entry = listWorkflows(ctx.agentsDir).workflows.find(
    (w) => w.name === stored.workflow,
  );
  let settings: AdaptiveSettings | undefined;
  try {
    if (entry) {
      settings = readAdaptive(loadWorkflow(entry.dir, 1, ctx.agentsDir));
    }
  } catch {
    // A broken folder still shows the stored plan, with agents as written.
  }
  const view = planView(stored, settings, ctx.store.tasks);
  if (json) {
    ctx.out(JSON.stringify(view, null, 2));
    return true;
  }
  const approved =
    view.approvedVersion !== undefined ? ` (v${view.approvedVersion})` : "";
  ctx.out(`plan for ${view.task}`);
  ctx.out(`  workflow: ${view.workflow}`);
  ctx.out(`  version: ${view.version}`);
  ctx.out(`  size: ${view.size}`);
  ctx.out(`  approval: ${view.approval}${approved}`);
  ctx.out(`  rationale: ${view.rationale}`);
  ctx.out(`steps (${view.done}/${view.total} done):`);
  for (const s of view.steps) {
    const deps = s.dependsOn.length > 0 ? s.dependsOn.join(", ") : "none";
    ctx.out(
      `  ${s.id}  ${s.status}  agent ${s.agent ?? "lead"}  depends on ${deps}`,
    );
  }
  ctx.out("revisions:");
  for (const r of view.revisions) {
    ctx.out(`  v${r.version}  ${r.reason ?? "first plan"}`);
  }
  return true;
}
