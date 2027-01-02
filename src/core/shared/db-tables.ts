import { allOf } from "./all-of.ts";

/** Tables the database tab may read (ADR 0046). Nothing else, and no writes. */
export type DbTable =
  | "messages"
  | "turns"
  | "turn_steps"
  | "audit"
  | "sessions"
  | "approvals"
  | "schedules"
  | "tasks"
  | "task_events"
  | "plans"
  | "plan_revisions"
  | "plan_steps"
  | "feedback"
  | "eval_runs"
  | "eval_results"
  | "eval_labels"
  | "eval_findings"
  | "eval_proposals"
  | "workflow_shapes"
  | "workflow_shape_versions"
  | "workflow_default_switches"
  | "workflow_runs"
  | "workflow_run_graphs"
  | "workflow_run_attempts"
  | "skills"
  | "skill_versions"
  | "skill_texts"
  | "skill_decisions"
  | "skill_store_state";

export const DB_TABLES = allOf<DbTable>()([
  "messages",
  "turns",
  "turn_steps",
  "audit",
  "sessions",
  "approvals",
  "schedules",
  "tasks",
  "task_events",
  "plans",
  "plan_revisions",
  "plan_steps",
  "feedback",
  "eval_runs",
  "eval_results",
  "eval_labels",
  "eval_findings",
  "eval_proposals",
  "workflow_shapes",
  "workflow_shape_versions",
  "workflow_default_switches",
  "workflow_runs",
  "workflow_run_graphs",
  "workflow_run_attempts",
  "skills",
  "skill_versions",
  "skill_texts",
  "skill_decisions",
  "skill_store_state",
]);

export const isDbTable = (name: string): name is DbTable =>
  (DB_TABLES as readonly string[]).includes(name);
