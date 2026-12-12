import {
  type CommandContext,
  UsageError,
} from "../../../adapters/cli/commands.ts";
import { listWorkflows } from "../../../adapters/definitions/workflow-listing.ts";
import { loadWorkflow } from "../../../adapters/definitions/workflows.ts";
import { planView } from "../../../core/app/queries/plan-view.ts";
import {
  type AdaptiveSettings,
  readAdaptive,
} from "../../../core/domain/workflows/adaptive-settings.ts";
import type { CliCommand } from "../../adapter-types.ts";

/** `pnpm cli plan <task_id> [--json]` (ADR 0120): exit 1 when the task has no plan. */
export const PLANS_CLI: CliCommand[] = [
  {
    name: "plan",
    usage:
      "plan <task_id> [--json]                 an adaptive run's plan: steps, status, agents, revisions",
    run: (ctx, rest) => {
      const [taskId] = rest;
      if (!taskId || rest.length > 1) {
        throw new UsageError("plan needs <task_id>");
      }
      if (!plan(ctx, taskId, ctx.json)) {
        ctx.err(`no plan for ${taskId}`);
        return 1;
      }
      return 0;
    },
  },
];

/**
 * Prints the stored plan of an adaptive workflow run (ADR 0120), as
 * `GET /api/tasks/:id/plan` returns it. False when the task has no plan.
 */
function plan(ctx: CommandContext, taskId: string, json: boolean) {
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
