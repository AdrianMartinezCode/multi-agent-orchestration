// The plans of adaptive workflow runs (ADR 0120) as a feature module (ADR
// 0136): get_plan, set_plan and update_plan. The plans store, the adaptive
// settings and the plan view stay in core: the workflow library reads them.
import { defineFeature } from "../types.ts";
import { PLANS_MIGRATION } from "./migration.ts";
import { PLAN_TOOLS } from "./tool.ts";

export const plans = defineFeature({
  id: "plans",
  tools: PLAN_TOOLS,
  migrations: [PLANS_MIGRATION],
  dependsOn: ["workflows"],
});
