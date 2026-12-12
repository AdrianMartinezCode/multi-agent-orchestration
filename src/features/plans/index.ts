// The plans of adaptive workflow runs (ADR 0120) as a feature module (ADR
// 0136): get_plan, set_plan and update_plan. The plans store is the feature's
// (`ports/store.ts`, `adapters/sqlite.ts`); the adaptive settings and the plan
// view stay in core: the workflow library reads them.
import { defineFeature } from "../adapter-types.ts";
import { SqlitePlans } from "./adapters/sqlite.ts";
import { PLANS_CLI } from "./cli.ts";
import { PLANS_MIGRATION } from "./migration.ts";
import { planRoutes } from "./route.ts";
import { PLAN_TOOLS } from "./tool.ts";

export const plans = defineFeature({
  id: "plans",
  tools: PLAN_TOOLS,
  migrations: [PLANS_MIGRATION],
  stores: (db) => ({ plans: new SqlitePlans(db) }),
  cli: PLANS_CLI,
  routes: planRoutes,
  dependsOn: ["workflows"],
});
