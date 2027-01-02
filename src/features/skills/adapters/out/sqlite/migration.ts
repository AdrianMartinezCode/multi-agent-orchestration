import type { Migration } from "../../../../adapter-types.ts";

// No row of these tables is deleted, and no version, text or decision changes:
// the triggers refuse it, also as an `OR REPLACE`, which fires no delete
// trigger. Nothing here refers to tasks or plugins.
const SKILLS_SQL = `
-- Skills, one row per skill (version 35).
CREATE TABLE IF NOT EXISTS skills (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  scope             TEXT NOT NULL,
  tags              TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  latest_version    INTEGER NOT NULL,
  published_version INTEGER,
  seed_hash         TEXT,
  rev               INTEGER NOT NULL,
  UNIQUE (scope, name)
);

-- Every version of a skill; files is a list of path, sha256 and bytes (version 35).
CREATE TABLE IF NOT EXISTS skill_versions (
  skill_id     TEXT NOT NULL REFERENCES skills (id),
  version      INTEGER NOT NULL,
  description  TEXT NOT NULL,
  files        TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  based_on     INTEGER,
  by_kind      TEXT NOT NULL CHECK (by_kind IN
                 ('seed', 'human', 'agent', 'external', 'plugin')),
  by_id        TEXT NOT NULL,
  by_task      TEXT,
  why          TEXT NOT NULL,
  tainted      INTEGER NOT NULL CHECK (tainted IN (0, 1)),
  made_at      TEXT NOT NULL,
  PRIMARY KEY (skill_id, version)
);

-- Each text once, shared by the versions that hold it (version 35).
CREATE TABLE IF NOT EXISTS skill_texts (
  sha256 TEXT PRIMARY KEY,
  text   TEXT NOT NULL
);

-- What was decided about versions, only ever added (version 35).
CREATE TABLE IF NOT EXISTS skill_decisions (
  skill_id TEXT NOT NULL REFERENCES skills (id),
  seq      INTEGER NOT NULL,
  version  INTEGER NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('published', 'rejected')),
  by_kind  TEXT NOT NULL CHECK (by_kind IN
             ('seed', 'human', 'agent', 'external', 'plugin')),
  by_id    TEXT NOT NULL,
  by_task  TEXT,
  made_at  TEXT NOT NULL,
  PRIMARY KEY (skill_id, seq)
);

-- One row: how many writes the store has had (version 35).
CREATE TABLE IF NOT EXISTS skill_store_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL
);
INSERT INTO skill_store_state (id, revision)
  SELECT 1, 0 WHERE NOT EXISTS (SELECT 1 FROM skill_store_state);

CREATE TRIGGER IF NOT EXISTS skills_kept
  BEFORE DELETE ON skills
  BEGIN SELECT RAISE(ABORT, 'a skill is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS skills_not_replaced
  BEFORE INSERT ON skills
  WHEN EXISTS (SELECT 1 FROM skills WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'a skill is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS skill_versions_kept
  BEFORE DELETE ON skill_versions
  BEGIN SELECT RAISE(ABORT, 'a version of a skill is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS skill_versions_fixed
  BEFORE UPDATE ON skill_versions
  BEGIN SELECT RAISE(ABORT, 'a version of a skill never changes'); END;
CREATE TRIGGER IF NOT EXISTS skill_versions_not_replaced
  BEFORE INSERT ON skill_versions
  WHEN EXISTS (SELECT 1 FROM skill_versions
    WHERE skill_id = NEW.skill_id AND version = NEW.version)
  BEGIN SELECT RAISE(ABORT, 'a version of a skill is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS skill_texts_kept
  BEFORE DELETE ON skill_texts
  BEGIN SELECT RAISE(ABORT, 'a text of a skill is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS skill_texts_fixed
  BEFORE UPDATE ON skill_texts
  BEGIN SELECT RAISE(ABORT, 'a text of a skill never changes'); END;
CREATE TRIGGER IF NOT EXISTS skill_texts_not_replaced
  BEFORE INSERT ON skill_texts
  WHEN EXISTS (SELECT 1 FROM skill_texts WHERE sha256 = NEW.sha256)
  BEGIN SELECT RAISE(ABORT, 'a text of a skill is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS skill_decisions_kept
  BEFORE DELETE ON skill_decisions
  BEGIN SELECT RAISE(ABORT, 'a decision on a skill is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS skill_decisions_fixed
  BEFORE UPDATE ON skill_decisions
  BEGIN SELECT RAISE(ABORT, 'a decision on a skill never changes'); END;
CREATE TRIGGER IF NOT EXISTS skill_decisions_not_replaced
  BEFORE INSERT ON skill_decisions
  WHEN EXISTS (SELECT 1 FROM skill_decisions
    WHERE skill_id = NEW.skill_id AND seq = NEW.seq)
  BEGIN SELECT RAISE(ABORT, 'a decision on a skill is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS skill_store_state_kept
  BEFORE DELETE ON skill_store_state
  BEGIN SELECT RAISE(ABORT, 'the state of the skill store is never deleted'); END;
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const SKILLS_MIGRATION: Migration = {
  version: 35,
  up: (db) => {
    db.exec(SKILLS_SQL);
  },
};
