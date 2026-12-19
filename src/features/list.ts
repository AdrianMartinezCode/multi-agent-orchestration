import type { FullFeature } from "./adapter-types.ts";
import { approvals } from "./approvals/index.ts";
import { evals } from "./evals/index.ts";
import { feedback } from "./feedback/index.ts";
import { memory } from "./memory/index.ts";
import { plans } from "./plans/index.ts";
import { plugins } from "./plugins/index.ts";
import { questions } from "./questions/index.ts";
import { tasks } from "./tasks/index.ts";
import { workflows } from "./workflows/index.ts";

/**
 * Every feature, in load order (ADR 0128). Read by `registry.ts` (core slots)
 * and `adapter-registry.ts` (adapter slots); nothing else imports it.
 */
export const FEATURES: FullFeature[] = [
  // First, so agents see the task tools right after send_message (ADR 0137).
  tasks,
  workflows,
  plans,
  memory,
  feedback,
  questions,
  approvals,
  plugins,
  evals,
];
