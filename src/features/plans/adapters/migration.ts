import type { Migration } from "../../adapter-types.ts";

const PLANS_SQL = `
-- Plans of adaptive workflow runs, one per run task (version 16, ADR 0120).
CREATE TABLE IF NOT EXISTS plans (
  task_id          TEXT PRIMARY KEY,
  workflow         TEXT NOT NULL,
  version          INTEGER NOT NULL,
  approval         TEXT NOT NULL CHECK (approval IN
                     ('pending', 'approved', 'rejected', 'not-required')),
  approved_version INTEGER,
  approval_by      TEXT,
  approval_note    TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plans_workflow ON plans (workflow, created_at);

-- Every version of a plan with the reason it replaced the last (version 16, ADR 0120).
CREATE TABLE IF NOT EXISTS plan_revisions (
  task_id    TEXT NOT NULL,
  version    INTEGER NOT NULL,
  size       TEXT NOT NULL,
  rationale  TEXT NOT NULL,
  risks_json TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  reason     TEXT,
  by_agent   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, version)
);

-- Status a plan step was given explicitly, kept across revisions (version 16, ADR 0120).
CREATE TABLE IF NOT EXISTS plan_steps (
  task_id    TEXT NOT NULL,
  step_id    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN
               ('pending', 'running', 'done', 'failed', 'skipped')),
  note       TEXT,
  by_agent   TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task_id, step_id)
);
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const PLANS_MIGRATION: Migration = {
  version: 16,
  up: (db) => {
    db.exec(PLANS_SQL);
  },
};
