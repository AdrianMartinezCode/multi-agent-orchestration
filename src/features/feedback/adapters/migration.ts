import type { Migration } from "../../adapter-types.ts";

/** Feedback on a finished task's result, one per giver and task (version 17, ADR 0126). */
const FEEDBACK_SQL = `
CREATE TABLE IF NOT EXISTS feedback (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL,
  agent          TEXT NOT NULL,
  given_by       TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('user', 'model')),
  rating         TEXT NOT NULL CHECK (rating IN ('good', 'mixed', 'bad')),
  categories_json TEXT NOT NULL,
  comment        TEXT,
  expected       TEXT,
  status         TEXT NOT NULL CHECK (status IN
                   ('noted', 'new', 'triaging', 'applied', 'handed-off', 'dismissed')),
  triage_task_id TEXT,
  resolution     TEXT,
  actions_json   TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (task_id, given_by)
);
CREATE INDEX IF NOT EXISTS feedback_agent ON feedback (agent, created_at);
CREATE INDEX IF NOT EXISTS feedback_triage ON feedback (triage_task_id);
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const FEEDBACK_MIGRATION: Migration = {
  version: 17,
  up: (db) => {
    db.exec(FEEDBACK_SQL);
  },
};
