import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { registry } from "../features/registry.ts";

/** The version the core schema below reaches. */
export const CORE_SCHEMA_VERSION = 17;

/** The highest of the core version and every feature migration's (ADR 0128). */
export const SCHEMA_VERSION = Math.max(
  CORE_SCHEMA_VERSION,
  ...registry.migrations.map((m) => m.version),
);

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT NOT NULL UNIQUE,
  thread      TEXT NOT NULL,
  from_agent  TEXT NOT NULL,
  to_agent    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  reply_to    TEXT,
  body        TEXT NOT NULL,
  hops        INTEGER NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'done', 'failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  lease_until TEXT,
  -- The message whose turn sent this one (version 6, ADR 0043).
  cause       TEXT,
  -- The team it was addressed to (version 13, ADR 0096).
  team        TEXT,
  -- The error of every released attempt, as a JSON array (version 14, ADR 0113).
  attempt_errors TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_queue ON messages (status, to_agent, seq);
CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread, seq);

CREATE TABLE IF NOT EXISTS audit (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  agent      TEXT NOT NULL,
  action     TEXT NOT NULL,
  args_json  TEXT NOT NULL,
  decision   TEXT NOT NULL,
  rule       TEXT NOT NULL,
  message_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS turns (
  message_id      TEXT PRIMARY KEY,
  agent           TEXT NOT NULL,
  output_text     TEXT NOT NULL,
  tool_calls_json TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  -- What the turn used (version 8, ADR 0053); null for older turns.
  metrics_json    TEXT
);

-- Claude Code session per agent and thread (version 2, ADR 0025).
CREATE TABLE IF NOT EXISTS sessions (
  agent      TEXT NOT NULL,
  thread     TEXT NOT NULL,
  session_id TEXT NOT NULL,
  -- sha256 of the system prompt the session started with (ADR 0029).
  prompt_hash TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (agent, thread)
);

-- Approval requests and one-shot grants (version 4, ADR 0037).
CREATE TABLE IF NOT EXISTS approvals (
  id         TEXT PRIMARY KEY,
  agent      TEXT NOT NULL,
  thread     TEXT NOT NULL,
  message_id TEXT NOT NULL,
  action     TEXT NOT NULL,
  args_json  TEXT NOT NULL,
  key        TEXT NOT NULL,
  rule       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'used')),
  reason     TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  -- Who decided: human, external:<name> or cancel (version 12, ADR 0093).
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS approvals_key ON approvals (agent, key, status);

-- Questions agents ask the human (version 9, ADR 0055).
CREATE TABLE IF NOT EXISTS questions (
  id           TEXT PRIMARY KEY,
  agent        TEXT NOT NULL,
  thread       TEXT NOT NULL,
  message_id   TEXT NOT NULL,
  question     TEXT NOT NULL,
  options_json TEXT NOT NULL,
  multiple     INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'answered')),
  answer       TEXT,
  created_at   TEXT NOT NULL,
  answered_at  TEXT,
  -- human, or cancel when dismissed (version 12, ADR 0093).
  answered_by  TEXT
);

-- Model calls and tool calls of committed turns (version 7, ADR 0045).
CREATE TABLE IF NOT EXISTS turn_steps (
  message_id TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  PRIMARY KEY (message_id, seq)
);

-- Tasks handed to agents, with A2A states (version 10, ADR 0064).
CREATE TABLE IF NOT EXISTS tasks (
  id             TEXT PRIMARY KEY,
  agent          TEXT NOT NULL,
  requested_by   TEXT NOT NULL,
  parent_task_id TEXT,
  thread         TEXT NOT NULL,
  -- Where the caller hears back (an agent's thread) and the message that asked.
  reply_thread   TEXT,
  cause          TEXT,
  input          TEXT NOT NULL,
  state          TEXT NOT NULL CHECK (state IN
                   ('submitted', 'working', 'input-required', 'completed', 'failed', 'canceled')),
  result         TEXT,
  error          TEXT,
  budget_usd     REAL,
  -- The repo the task's agent works in, when the caller named one (version 11, ADR 0073).
  workspace      TEXT,
  -- The team it was addressed to (version 13, ADR 0096).
  team           TEXT,
  cost_usd      REAL NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_requested_by ON tasks (requested_by, state);
CREATE INDEX IF NOT EXISTS tasks_agent ON tasks (agent, state);

-- Each task's events, resumable by seq (version 10, ADR 0064).
CREATE TABLE IF NOT EXISTS task_events (
  task_id    TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL,
  data_json  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, seq)
);

-- Outside callers external:<name>; only the token's hash (version 10, ADR 0066).
CREATE TABLE IF NOT EXISTS externals (
  name         TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT,
  -- Whether the human let it decide approvals (version 12, ADR 0093).
  can_approve  INTEGER NOT NULL DEFAULT 0
);

-- Outside sessions following tasks, agents and threads (version 15, ADR 0118).
CREATE TABLE IF NOT EXISTS subscribers (
  caller         TEXT NOT NULL,
  session        TEXT NOT NULL,
  -- The task_events rowid delivered up to.
  task_cursor    INTEGER NOT NULL,
  -- Approval and question ids already told, as a JSON array.
  told_json      TEXT NOT NULL DEFAULT '[]',
  created_at     TEXT NOT NULL,
  PRIMARY KEY (caller, session)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  caller     TEXT NOT NULL,
  session    TEXT NOT NULL,
  target     TEXT NOT NULL,
  level      TEXT NOT NULL CHECK (level IN ('actionable', 'all')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (caller, session, target)
);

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

-- Feedback on a finished task's result, one per giver and task (version 17, ADR 0126).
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

-- When each schedule last fired (version 5, ADR 0038).
CREATE TABLE IF NOT EXISTS schedules (
  name          TEXT PRIMARY KEY,
  last_fired_at TEXT NOT NULL
);
`;

/** Opens (or creates) the database with durable settings and the current schema. */
export function openDatabase(path: string): Database.Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("busy_timeout = 5000");
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${version} is newer than this code (${SCHEMA_VERSION})`,
    );
  }
  // v6 (ADR 0043): messages record their cause. Checked by column, not version,
  // because a table created before v6 may sit under any older version.
  const columns = db.pragma("table_info(messages)") as { name: string }[];
  if (columns.length > 0 && !columns.some((c) => c.name === "cause")) {
    db.exec("ALTER TABLE messages ADD COLUMN cause TEXT");
  }
  // v8 (ADR 0053): turns record their metrics. Same column check as v6.
  const turnColumns = db.pragma("table_info(turns)") as { name: string }[];
  if (
    turnColumns.length > 0 &&
    !turnColumns.some((c) => c.name === "metrics_json")
  ) {
    db.exec("ALTER TABLE turns ADD COLUMN metrics_json TEXT");
  }
  // v11 (ADR 0073): tasks record the repo they work in. Same column check.
  const taskColumns = db.pragma("table_info(tasks)") as { name: string }[];
  if (
    taskColumns.length > 0 &&
    !taskColumns.some((c) => c.name === "workspace")
  ) {
    db.exec("ALTER TABLE tasks ADD COLUMN workspace TEXT");
  }
  // v12 (ADR 0093): who decided, and who may. v13 (ADR 0096): the team a message
  // or task was addressed to. Same column check.
  for (const [table, column, type] of [
    ["messages", "team", "TEXT"],
    ["messages", "attempt_errors", "TEXT"],
    ["tasks", "team", "TEXT"],
    ["approvals", "decided_by", "TEXT"],
    ["questions", "answered_by", "TEXT"],
    ["externals", "can_approve", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    const have = db.pragma(`table_info(${table})`) as { name: string }[];
    if (have.length > 0 && !have.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }
  db.exec(SCHEMA);
  // Feature migrations newer than the file, in version order (ADR 0128).
  for (const m of registry.migrations) {
    if (m.version > version) m.up(db);
  }
  if (version === 2) {
    // v3 (ADR 0029): sessions remember the system prompt they started with.
    db.exec("ALTER TABLE sessions ADD COLUMN prompt_hash TEXT");
  }
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
  return db;
}
