import type { Migration } from "../../adapter-types.ts";

/**
 * The five tables of evals (version 20, ADR 0162 §6). Scorecards are read from
 * the existing tables; these hold suite runs, their results, labels, findings
 * and proposals.
 */
const EVALS_SQL = `
CREATE TABLE IF NOT EXISTS eval_runs (
  id          TEXT PRIMARY KEY,
  target      TEXT NOT NULL,
  suite       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('regression', 'capability')),
  git_sha     TEXT,
  dirty       INTEGER NOT NULL DEFAULT 0,
  trials      INTEGER NOT NULL,
  status      TEXT NOT NULL,
  cost_usd    REAL NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  ended_at    TEXT,
  conclusions TEXT
);
CREATE INDEX IF NOT EXISTS eval_runs_target ON eval_runs (target, started_at);

CREATE TABLE IF NOT EXISTS eval_results (
  id         TEXT PRIMARY KEY,
  run_id     TEXT,
  case_id    TEXT NOT NULL,
  trial      INTEGER NOT NULL,
  task_id    TEXT NOT NULL,
  dimension  TEXT NOT NULL,
  verdict    TEXT NOT NULL CHECK (verdict IN ('pass', 'fail', 'unknown')),
  value      REAL,
  grader     TEXT NOT NULL,
  reason     TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eval_results_task ON eval_results (task_id);
CREATE INDEX IF NOT EXISTS eval_results_run ON eval_results (run_id);

CREATE TABLE IF NOT EXISTS eval_labels (
  id      TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  rubric  TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('pass', 'fail')),
  by      TEXT NOT NULL,
  split   TEXT NOT NULL CHECK (split IN ('train', 'dev', 'test')),
  at      TEXT NOT NULL,
  UNIQUE (task_id, rubric, by)
);

CREATE TABLE IF NOT EXISTS eval_findings (
  id      TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  target  TEXT NOT NULL,
  label   TEXT NOT NULL,
  note    TEXT,
  by      TEXT NOT NULL,
  at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eval_findings_target ON eval_findings (target, at);

CREATE TABLE IF NOT EXISTS eval_proposals (
  id            TEXT PRIMARY KEY,
  target        TEXT NOT NULL,
  findings_json TEXT NOT NULL,
  change        TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN
                  ('proposed', 'approved', 'rejected', 'landed', 'confirmed', 'refuted')),
  task_id       TEXT,
  before_run    TEXT,
  after_run     TEXT,
  outcome       TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const EVALS_MIGRATION: Migration = {
  version: 20,
  up: (db) => {
    db.exec(EVALS_SQL);
  },
};

/**
 * Version 22 (ADR 0168 §2): the ref a run read its cases from and the tree of the
 * commit they came from (`ref` stays empty for a run of the checkout). Each
 * column is added only when it is missing.
 */
export const EVALS_MIGRATION_V22: Migration = {
  version: 22,
  up: (db) => {
    const have = db.pragma("table_info(eval_runs)") as { name: string }[];
    for (const column of ["ref", "tree"]) {
      if (!have.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE eval_runs ADD COLUMN ${column} TEXT`);
      }
    }
  },
};

/**
 * Version 24 (ADR 0173): the reports inbox. A report names a target and the tasks
 * that show it, who reported, and, once it is investigated, the task that does so
 * and the verdict. Idempotent, like the first migration.
 */
export const EVALS_MIGRATION_V24: Migration = {
  version: 24,
  up: (db) => {
    db.exec(`
CREATE TABLE IF NOT EXISTS eval_reports (
  id                 TEXT PRIMARY KEY,
  target             TEXT NOT NULL,
  task_ids_json      TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN
                       ('bug', 'bad-decision', 'suspicious', 'regression', 'other')),
  what               TEXT NOT NULL,
  expected           TEXT,
  reporter           TEXT NOT NULL,
  signal             TEXT,
  from_task          TEXT,
  reply_thread       TEXT,
  status             TEXT NOT NULL CHECK (status IN ('open', 'investigating', 'closed')),
  investigation_task TEXT,
  verdict            TEXT CHECK (verdict IS NULL OR verdict IN
                       ('confirmed', 'not-reproduced', 'one-off', 'not-an-agent-problem')),
  severity           TEXT CHECK (severity IS NULL OR severity IN ('low', 'medium', 'high')),
  summary            TEXT,
  created_at         TEXT NOT NULL,
  closed_at          TEXT
);
CREATE INDEX IF NOT EXISTS eval_reports_target ON eval_reports (target, created_at);
`);
  },
};

/**
 * Version 27 (L2, automatic labelling): the rubric version and model an agent
 * label was made with, one job row per labelling attempt, and the single settings
 * row (off by default). Idempotent, like the others.
 */
export const EVALS_MIGRATION_V27: Migration = {
  version: 27,
  up: (db) => {
    const have = db.pragma("table_info(eval_labels)") as { name: string }[];
    for (const column of ["rubric_sha", "model"]) {
      if (!have.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE eval_labels ADD COLUMN ${column} TEXT`);
      }
    }
    db.exec(`
CREATE TABLE IF NOT EXISTS eval_label_jobs (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL,
  rubric        TEXT NOT NULL,
  rubric_sha    TEXT NOT NULL,
  attempt       INTEGER NOT NULL,
  label_task_id TEXT NOT NULL UNIQUE,
  state         TEXT NOT NULL CHECK (state IN
                  ('working', 'labelled', 'unsure', 'failed', 'retried')),
  verdict       TEXT CHECK (verdict IS NULL OR verdict IN ('pass', 'fail', 'unsure')),
  rationale     TEXT,
  evidence      TEXT,
  error         TEXT,
  model         TEXT,
  created_at    TEXT NOT NULL,
  ended_at      TEXT,
  UNIQUE (task_id, rubric, rubric_sha, attempt)
);
CREATE INDEX IF NOT EXISTS eval_label_jobs_state ON eval_label_jobs (state, created_at);

CREATE TABLE IF NOT EXISTS eval_labelling (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  enabled     INTEGER NOT NULL DEFAULT 0,
  max_running INTEGER NOT NULL DEFAULT 2,
  daily_usd   REAL NOT NULL DEFAULT 5,
  task_usd    REAL NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO eval_labelling (id) VALUES (1);
`);
  },
};

/**
 * Version 28 (ADR 0198): the runs whose end is still to be told, and to whom. A
 * row is removed in the transaction that queues the message.
 */
export const EVALS_MIGRATION_V28: Migration = {
  version: 28,
  up: (db) => {
    db.exec(`
CREATE TABLE IF NOT EXISTS eval_run_waits (
  run_id TEXT PRIMARY KEY,
  thread TEXT NOT NULL,
  agent  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eval_run_waits_thread ON eval_run_waits (thread);
`);
  },
};

/**
 * Version 21 (E3, ADR 0162 §5): what the judge cache is keyed on
 * (`judge_model`, `result_hash`) and what tells a run a dead process left
 * `running` (`pid`, `host`). Each column is added only when it is missing.
 */
export const EVALS_MIGRATION_V21: Migration = {
  version: 21,
  up: (db) => {
    for (const [table, column, type] of [
      ["eval_results", "judge_model", "TEXT"],
      ["eval_results", "result_hash", "TEXT"],
      ["eval_runs", "pid", "INTEGER"],
      ["eval_runs", "host", "TEXT"],
    ]) {
      const have = db.pragma(`table_info(${table})`) as { name: string }[];
      if (!have.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
    }
    db.exec(
      "CREATE INDEX IF NOT EXISTS eval_results_task_grader ON eval_results (task_id, grader)",
    );
  },
};
