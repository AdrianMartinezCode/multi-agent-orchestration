import type { Hono } from "hono";
import { planView } from "../../../core/app/queries/plan-view.ts";
import {
  type AdaptiveSettings,
  readAdaptive,
} from "../../../core/domain/workflows/adaptive-settings.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { Repositories } from "../../../ports/store/store.ts";
import type { PlanRepos } from "../ports/store.ts";

/**
 * `GET /api/tasks/:id/plan` (ADR 0120): the plan of an adaptive workflow run,
 * as `GET /api/workflows/:name` shows it in `kindView.plans`; 404 when the task
 * has none. Agents are resolved through the workflow's library when it loads.
 */
export function planRoutes(
  app: Hono,
  deps: {
    definitions: Definitions;
    store: Pick<Repositories, "tasks"> & PlanRepos;
  },
): void {
  app.get("/api/tasks/:id/plan", (c) => {
    const plan = deps.store.plans.get(c.req.param("id"));
    if (!plan) return c.json({ error: "no plan for this task" }, 404);
    const entry = deps.definitions
      .workflows()
      .workflows.find((w) => w.name === plan.workflow);
    let settings: AdaptiveSettings | undefined;
    try {
      if (entry) {
        settings = readAdaptive(deps.definitions.workflow(entry.dir));
      }
    } catch {
      // A broken folder still shows the stored plan, with agents as written.
    }
    return c.json(planView(plan, settings, deps.store.tasks));
  });
}
