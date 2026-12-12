// The agent task tools (ADR 0065, 0090) as a feature module (ADR 0137):
// create_task, update_task, reply_task, cancel_task, get_task and list_tasks,
// with their parsing, gate term, guards and effect. The rest of tasks stays in
// core because core reads it: the task `Action` variants (task-service and
// address build them), the task store and thread helpers, task-service,
// task-guards, tasks.ts (ops, cascades, relations), task-views, the watchdog
// and timeouts, and the frontmatter keys `accepts_tasks_from`,
// `max_budget_usd` and `max_concurrent_tasks` with the `accepts_tasks_from/2`
// fact. Outside callers' task actions take this feature's gate term too.
// Outside callers' seven task tools on `/mcp/external` and the `/api/tasks`
// routes are here too (ADR 0138); the notice tools, the `/external/*` routes,
// `handleExternal` and auth stay core.
import { defineFeature } from "../adapter-types.ts";
import { taskRoutes } from "./adapters/route.ts";
import { TASKS_EXTERNAL } from "./app/external.ts";
import { TASK_TOOLS } from "./app/tool.ts";

export const tasks = defineFeature({
  id: "tasks",
  tools: TASK_TOOLS,
  external: TASKS_EXTERNAL,
  routes: taskRoutes,
});
