// Stored plans of adaptive workflow runs (ADR 0120): one plan per run task,
// every revision kept with its reason, the approval state, and the explicit
// status of each step. Checking a plan is not done here: the plans feature
// does it (src/features/plans/check.ts, ADR 0136).
import type Database from "better-sqlite3";
import { now } from "./rows.ts";

export const STEP_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "skipped",
] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const PLAN_APPROVALS = [
  "pending",
  "approved",
  "rejected",
  "not-required",
] as const;
export type PlanApproval = (typeof PLAN_APPROVALS)[number];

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

type PlanRow = {
  task_id: string;
  workflow: string;
  version: number;
  approval: PlanApproval;
  approved_version: number | null;
  approval_by: string | null;
  approval_note: string | null;
  created_at: string;
  updated_at: string;
};

type RevisionRow = {
  version: number;
  size: string;
  rationale: string;
  risks_json: string;
  steps_json: string;
  reason: string | null;
  by_agent: string;
  created_at: string;
};

type MarkRow = {
  step_id: string;
  status: StepStatus;
  note: string | null;
  by_agent: string;
  updated_at: string;
};

export class SqlitePlans implements PlanStore {
  constructor(private readonly db: Database.Database) {}

  get(taskId: string): StoredPlan | null {
    const row = this.db
      .prepare("SELECT * FROM plans WHERE task_id = ?")
      .get(taskId) as PlanRow | undefined;
    return row ? this.toPlan(row) : null;
  }

  byWorkflow(workflow: string): StoredPlan[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM plans WHERE workflow = ? ORDER BY created_at DESC, rowid DESC",
      )
      .all(workflow) as PlanRow[];
    return rows.map((r) => this.toPlan(r));
  }

  revise(
    taskId: string,
    workflow: string,
    rev: NewRevision,
    approval: ApprovalChange,
  ): StoredPlan {
    return this.db.transaction(() => {
      const at = now();
      const known = this.get(taskId);
      const version = (known?.version ?? 0) + 1;
      if (known) {
        this.db
          .prepare(
            "UPDATE plans SET version = ?, updated_at = ? WHERE task_id = ?",
          )
          .run(version, at, taskId);
      } else {
        this.db
          .prepare(
            `INSERT INTO plans (task_id, workflow, version, approval, created_at, updated_at)
             VALUES (?, ?, 1, 'pending', ?, ?)`,
          )
          .run(taskId, workflow, at, at);
      }
      this.db
        .prepare(
          `INSERT INTO plan_revisions (task_id, version, size, rationale, risks_json,
                                       steps_json, reason, by_agent, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          taskId,
          version,
          rev.size,
          rev.rationale,
          JSON.stringify(rev.risks),
          JSON.stringify(rev.steps),
          rev.reason ?? null,
          rev.by,
          at,
        );
      return this.setApproval(taskId, approval);
    })();
  }

  setApproval(taskId: string, change: ApprovalChange): StoredPlan {
    const known = this.get(taskId);
    if (!known) throw new Error(`no plan for task ${taskId}`);
    const approvedVersion =
      change.approval === "approved"
        ? (change.version ?? known.version)
        : change.approval === "not-required"
          ? known.version
          : null;
    this.db
      .prepare(
        `UPDATE plans SET approval = ?, approved_version = ?, approval_by = ?,
                          approval_note = ?, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(
        change.approval,
        approvedVersion,
        change.by ?? null,
        change.note ?? null,
        now(),
        taskId,
      );
    return this.get(taskId) as StoredPlan;
  }

  mark(
    taskId: string,
    stepId: string,
    status: StepStatus,
    by: string,
    note?: string,
  ): StoredPlan {
    const at = now();
    this.db
      .prepare(
        `INSERT INTO plan_steps (task_id, step_id, status, note, by_agent, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (task_id, step_id) DO UPDATE SET status = excluded.status,
           note = excluded.note, by_agent = excluded.by_agent, updated_at = excluded.updated_at`,
      )
      .run(taskId, stepId, status, note ?? null, by, at);
    this.db
      .prepare("UPDATE plans SET updated_at = ? WHERE task_id = ?")
      .run(at, taskId);
    return this.get(taskId) as StoredPlan;
  }

  private toPlan(row: PlanRow): StoredPlan {
    const revisions = (
      this.db
        .prepare(
          "SELECT * FROM plan_revisions WHERE task_id = ? ORDER BY version",
        )
        .all(row.task_id) as RevisionRow[]
    ).map(
      (r): PlanRevision => ({
        version: r.version,
        size: r.size,
        rationale: r.rationale,
        risks: JSON.parse(r.risks_json) as string[],
        steps: JSON.parse(r.steps_json) as PlanStep[],
        ...(r.reason !== null && { reason: r.reason }),
        by: r.by_agent,
        createdAt: r.created_at,
      }),
    );
    const marks: Record<string, StepMark> = {};
    for (const m of this.db
      .prepare("SELECT * FROM plan_steps WHERE task_id = ?")
      .all(row.task_id) as MarkRow[]) {
      marks[m.step_id] = {
        status: m.status,
        ...(m.note !== null && { note: m.note }),
        by: m.by_agent,
        at: m.updated_at,
      };
    }
    return {
      taskId: row.task_id,
      workflow: row.workflow,
      version: row.version,
      approval: row.approval,
      ...(row.approved_version !== null && {
        approvedVersion: row.approved_version,
      }),
      ...(row.approval_by !== null && { approvalBy: row.approval_by }),
      ...(row.approval_note !== null && { approvalNote: row.approval_note }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      revisions,
      marks,
    };
  }
}
