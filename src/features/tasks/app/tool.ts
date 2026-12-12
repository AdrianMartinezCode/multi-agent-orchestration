import type { FeatureTool } from "../../types.ts";
import { TASK_TOOL_SPECS } from "../domain/specs.ts";
import { taskTerm, toTaskAction } from "./action.ts";
import { executeTask } from "./execute.ts";
import { prepareTask, taskGateFacts } from "./guards.ts";

/** The tools the gate gets task facts for (ADR 0067, 0090). */
const WITH_FACTS = new Set([
  "create_task",
  "reply_task",
  "cancel_task",
  "get_task",
]);

type Facts = NonNullable<ReturnType<typeof taskGateFacts>>;

/** The six task tools, offered to every agent; each makes the kind it is named. */
export const TASK_TOOLS: FeatureTool[] = TASK_TOOL_SPECS.map(
  ({ name, description, parameters }): FeatureTool => ({
    name,
    kind: name,
    description,
    inputSchema: parameters as Record<string, unknown>,
    toAction: toTaskAction,
    term: taskTerm,
    prepare: prepareTask,
    ...(WITH_FACTS.has(name) && {
      facts: (action, ctx) => taskGateFacts(action, ctx) as Facts,
    }),
    execute: (action, ctx, _decision, state) => executeTask(action, ctx, state),
  }),
);
