import type { Migration } from "../../adapter-types.ts";

/** Changes an outside session proposed to agents' notes (version 23, ADR 0169). */
const MEMORY_CHANGES_SQL = `
CREATE TABLE IF NOT EXISTS memory_changes (
  id           TEXT PRIMARY KEY,
  agent        TEXT NOT NULL,
  scope        TEXT NOT NULL CHECK (scope IN ('role', 'project')),
  project_key  TEXT,
  topic        TEXT NOT NULL,
  note_id      TEXT NOT NULL,
  op           TEXT NOT NULL CHECK (op IN ('edit', 'delete')),
  old_text     TEXT NOT NULL,
  new_text     TEXT,
  proposed_by  TEXT NOT NULL,
  proposed_at  TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN
                 ('pending', 'applied', 'rejected', 'replaced', 'stale')),
  decided_by   TEXT,
  decided_at   TEXT,
  reason       TEXT
);
CREATE INDEX IF NOT EXISTS memory_changes_status ON memory_changes (status, proposed_at);
CREATE INDEX IF NOT EXISTS memory_changes_note ON memory_changes (agent, note_id);
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const MEMORY_MIGRATION: Migration = {
  version: 23,
  up: (db) => {
    db.exec(MEMORY_CHANGES_SQL);
  },
};
