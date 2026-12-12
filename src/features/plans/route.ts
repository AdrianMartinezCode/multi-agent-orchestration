import type { Hono } from "hono";
import { listWorkflows } from "../../adapters/definitions/workflow-listing.ts";
import { loadWorkflow } from "../../adapters/definitions/workflows.ts";
import { planView } from "../../core/app/queries/plan-view.ts";
import {
  type AdaptiveSettings,
  readAdaptive,
} from "../../core/domain/workflows/adaptive-settings.ts";
import type { Store } from "../../ports/store/store.ts";

/**
 * `GET /api/tasks/:id/plan` (ADR 0120): the plan of an adaptive workflow run,
 * as `GET /api/workflows/:name` shows it in `kindView.plans`; 404 when the task
 * has none. Agents are resolved through the workflow's library when it loads.
 */
export function planRoutes(
  app: Hono,
  deps: { agentsDir: string; store: Pick<Store, "tasks" | "plans"> },
): void {
  app.get("/api/tasks/:id/plan", (c) => {
    const plan = deps.store.plans.get(c.req.param("id"));
    if (!plan) return c.json({ error: "no plan for this task" }, 404);
    const entry = listWorkflows(deps.agentsDir).workflows.find(
      (w) => w.name === plan.workflow,
    );
    let settings: AdaptiveSettings | undefined;
    try {
      if (entry) {
        settings = readAdaptive(loadWorkflow(entry.dir, 1, deps.agentsDir));
      }
    } catch {
      // A broken folder still shows the stored plan, with agents as written.
    }
    return c.json(planView(plan, settings, deps.store.tasks));
  });
}
