// give_feedback for agents (ADR 0169 §7, deferred in ADR 0126): an agent rates
// a finished subtask it asked for. The rating is stored as source agent, status
// noted, and never triaged. Gated as `rate_task(TaskId)`.

import { taskIdOf } from "../../../core/domain/task.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import { CATEGORIES, RATINGS } from "../domain/values.ts";
import { rateSubtask } from "./service.ts";

/** An agent's rating of one subtask; `rating` and the rest are checked when it runs. */
type RateTask = {
  kind: "rate_task";
  taskId: string;
  rating: unknown;
  categories?: unknown;
  comment?: unknown;
  expected?: unknown;
};
const asRate = (a: FeatureAction) => a as unknown as RateTask;

/** Judges of evals never rate: they read items, they are not asked to improve them. */
const judgesEvals = (spec: AgentSpec) =>
  (spec as { judgesEvals?: boolean }).judgesEvals === true;

export const GIVE_FEEDBACK: FeatureTool = {
  name: "give_feedback",
  kind: "rate_task",
  description:
    "Rate how a subtask you asked for went, once it has ended: good, mixed or bad, with a comment. Only a direct subtask of your current task is accepted. The rating is recorded for the human and the evals team; it changes nothing by itself and nobody triages it. Rating the same task again replaces your earlier rating.",
  inputSchema: {
    type: "object",
    properties: {
      task_id: { type: "string", description: "The subtask you asked for" },
      rating: { type: "string", enum: [...RATINGS] },
      categories: {
        type: "array",
        items: { type: "string", enum: [...CATEGORIES] },
        description: "Optional labels for what went well or wrong",
      },
      comment: {
        type: "string",
        description: "What was good or wrong, in a sentence or two",
      },
      expected: {
        type: "string",
        description: "Optional: what the right result would have been",
      },
    },
    required: ["task_id", "rating"],
  },
  offered: (spec) => !judgesEvals(spec),
  toAction({ args }) {
    const id = args.task_id;
    if (typeof id !== "string" || id.trim() === "") {
      return { error: "give_feedback needs a non-empty 'task_id'" };
    }
    const action: RateTask = {
      kind: "rate_task",
      taskId: id.trim(),
      rating: args.rating,
      categories: args.categories,
      comment: args.comment,
      expected: args.expected,
    };
    return { action: action as unknown as FeatureAction };
  },
  term: (action) => ["rate_task", asRate(action).taskId],
  execute(action, ctx) {
    const current = taskIdOf(ctx.trigger.thread);
    if (!current) {
      return "error: give_feedback works from a task, and this turn is not in one";
    }
    const { kind: _kind, ...req } = asRate(action);
    try {
      const f = rateSubtask(ctx.approvals.store, ctx.spec.id, current, req);
      return `recorded your rating ${f.id} of task ${f.taskId} (${f.rating}); nobody triages it`;
    } catch (e) {
      if (e instanceof Error) return `error: ${e.message}`;
      throw e;
    }
  },
};
