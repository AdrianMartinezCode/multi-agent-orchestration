// Stored plans of adaptive workflow runs (ADR 0120): one plan per run task,
// every revision kept with its reason, the approval state, and the explicit
// status of each step. Checking a plan is not done here: the plans feature
// does it (src/features/plans/app/check.ts, ADR 0136). The list of step
// statuses is here, so the plan tool reads it without the adapter; the other
// lists of allowed values stay in src/features/plans/adapters/sqlite.ts.

export const STEP_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "skipped",
] as const;

export type StepStatus = (typeof STEP_STATUSES)[number];

export type PlanApproval = "pending" | "approved" | "rejected" | "not-required";

export type PlanStep = {
  /** Unique in the plan: `scout`, `build-api`. */
  id: string;
  /** A step template (a file with `when:`) of the workflow's library. */
  template: string;
  title: string;
  /** Who does it; the template's agent when absent, the lead when neither has one. */
  agent?: string;
  dependsOn: string[];
  gate?: "human";
  acceptance: string[];
};

export type PlanRevision = {
  version: number;
  size: string;
  rationale: string;
  risks: string[];
  steps: PlanStep[];
  /** Why this version replaced the last; absent on version 1. */
  reason?: string;
  by: string;
  createdAt: string;
};

export type StepMark = {
  status: StepStatus;
  note?: string;
  by: string;
  at: string;
};

export type StoredPlan = {
  taskId: string;
  workflow: string;
  /** The newest revision's version. */
  version: number;
  approval: PlanApproval;
  /** The version the approval holds for. */
  approvedVersion?: number;
  approvalBy?: string;
  approvalNote?: string;
  createdAt: string;
  updatedAt: string;
  /** Oldest first; the last is the current plan. */
  revisions: PlanRevision[];
  /** Explicit step statuses by step id, kept across revisions. */
  marks: Record<string, StepMark>;
};

export type NewRevision = Omit<PlanRevision, "version" | "createdAt">;

export type ApprovalChange = {
  approval: PlanApproval;
  by?: string;
  note?: string;
  /** For `approved`: the version it holds for; the newest by default. */
  version?: number;
};

export interface PlanStore {
  get(taskId: string): StoredPlan | null;
  /** Plans of runs of `workflow`, newest first. */
  byWorkflow(workflow: string): StoredPlan[];
  /** Adds the next revision (version 1 creates the plan) with its approval state. */
  revise(
    taskId: string,
    workflow: string,
    rev: NewRevision,
    approval: ApprovalChange,
  ): StoredPlan;
  setApproval(taskId: string, change: ApprovalChange): StoredPlan;
  mark(
    taskId: string,
    stepId: string,
    status: StepStatus,
    by: string,
    note?: string,
  ): StoredPlan;
}

/** What code that reads or writes plans takes: the plan repository, under the name callers use. */
export type PlanRepos = { readonly plans: PlanStore };

// The feature adds its repository to the store port; core never names it.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends PlanRepos {}
}
