// A planner sizes a plan to the task from the workflow's step library, and the
// run follows that plan (ADR 0121). Its keys, check, router note and view are
// filled in by its own change; until then it adds nothing.
import type { WorkflowKindDef } from "./types.ts";

export const adaptive: WorkflowKindDef = { rootKeys: [], fileKeys: [] };
