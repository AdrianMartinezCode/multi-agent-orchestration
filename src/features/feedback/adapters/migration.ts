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

/** The table as version 25 has it: the source CHECK also allows `agent`. */
const FEEDBACK_SQL_V24 = `
CREATE TABLE feedback_v24 (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL,
  agent          TEXT NOT NULL,
  given_by       TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('user', 'model', 'agent')),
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
`;

/**
 * Version 25 (ADR 0173): an agent may rate a subtask, so the source CHECK also
 * allows `agent`. SQLite cannot change a CHECK, so the table is rebuilt with its
 * rows and indexes. Idempotent: a table that already allows `agent` is kept.
 */
export const FEEDBACK_MIGRATION_V25: Migration = {
  version: 25,
  up: (db) => {
    const row = db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get("feedback") as { sql: string } | undefined;
    if (!row || row.sql.includes("'agent'")) return;
    db.transaction(() => {
      db.exec(FEEDBACK_SQL_V24);
      db.exec("INSERT INTO feedback_v24 SELECT * FROM feedback");
      db.exec("DROP TABLE feedback");
      db.exec("ALTER TABLE feedback_v24 RENAME TO feedback");
      db.exec(`
CREATE INDEX IF NOT EXISTS feedback_agent ON feedback (agent, created_at);
CREATE INDEX IF NOT EXISTS feedback_triage ON feedback (triage_task_id);
`);
    })();
  },
};

/** The table as version 26 has it: more sources and the human's `quote`. */
const FEEDBACK_SQL_V26 = `
CREATE TABLE feedback_v26 (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL,
  agent          TEXT NOT NULL,
  given_by       TEXT NOT NULL,
  source         TEXT NOT NULL CHECK (source IN ('user', 'model', 'agent', 'reaction')),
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
  quote          TEXT,
  UNIQUE (task_id, given_by)
);
`;

/** Every column the table had before version 26, in order (no `SELECT *`). */
const FEEDBACK_COLUMNS_BEFORE_V26 = `id, task_id, agent, given_by, source, rating,
  categories_json, comment, expected, status, triage_task_id, resolution,
  actions_json, created_at, updated_at`;

/**
 * Which reaction of the human was read for which message, to read each one once,
 * cap the calls per day and measure the cost (ADR 0172).
 */
const REACTION_READS_SQL = `
CREATE TABLE IF NOT EXISTS reaction_reads (
  key        TEXT PRIMARY KEY,
  session    TEXT,
  task_id    TEXT,
  rating     TEXT,
  cost_usd   REAL,
  outcome    TEXT,
  created_at TEXT
);
`;

/**
 * Version 26 (ADR 0172): a rating may come from the human's reaction (source
 * `reaction`, with the `quote` it came from), and `reaction_reads` records each
 * message read. SQLite cannot change a CHECK, so the table is rebuilt with its
 * rows and indexes. Idempotent: a table that already allows `reaction` is kept.
 */
export const FEEDBACK_MIGRATION_V26: Migration = {
  version: 26,
  up: (db) => {
    const row = db
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get("feedback") as { sql: string } | undefined;
    if (!row) {
      db.exec(REACTION_READS_SQL);
      return;
    }
    db.transaction(() => {
      if (!row.sql.includes("'reaction'")) {
        db.exec(FEEDBACK_SQL_V26);
        db.exec(
          `INSERT INTO feedback_v26 (${FEEDBACK_COLUMNS_BEFORE_V26})
           SELECT ${FEEDBACK_COLUMNS_BEFORE_V26} FROM feedback`,
        );
        db.exec("DROP TABLE feedback");
        db.exec("ALTER TABLE feedback_v26 RENAME TO feedback");
        db.exec(`
CREATE INDEX IF NOT EXISTS feedback_agent ON feedback (agent, created_at);
CREATE INDEX IF NOT EXISTS feedback_triage ON feedback (triage_task_id);
`);
      }
      db.exec(REACTION_READS_SQL);
    })();
  },
};

/** Idempotent: it may run on a fresh file right after the core schema. */
export const FEEDBACK_MIGRATION: Migration = {
  version: 17,
  up: (db) => {
    db.exec(FEEDBACK_SQL);
  },
};
