import type { Migration } from "../../../../adapter-types.ts";

// The messages of channels and what each instance was given of them. No row is
// deleted and a message never changes. The triggers refuse it, also as an
// `OR REPLACE`, which fires no delete trigger. Nothing here refers to tasks or
// runs, so nothing cascades in from them.
const CHANNELS_SQL = `
-- One row per channel that has a message.
CREATE TABLE IF NOT EXISTS channels (
  id         TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL CHECK (owner_kind IN ('task', 'run')),
  owner_id   TEXT NOT NULL,
  opened_at  TEXT NOT NULL
);

-- Posts and replies, numbered in their channel.
CREATE TABLE IF NOT EXISTS channel_messages (
  id             TEXT PRIMARY KEY,
  channel_id     TEXT NOT NULL REFERENCES channels (id),
  seq            INTEGER NOT NULL CHECK (seq >= 1),
  reply_to       TEXT REFERENCES channel_messages (id),
  author_task_id TEXT NOT NULL,
  author_agent   TEXT NOT NULL,
  trigger_id     TEXT NOT NULL,
  text           TEXT NOT NULL,
  tainted        INTEGER NOT NULL CHECK (tainted IN (0, 1)),
  created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_messages_seq
  ON channel_messages (channel_id, seq);
-- A turn that runs again stores nothing twice. A post counts as reply to ''.
CREATE UNIQUE INDEX IF NOT EXISTS channel_messages_once
  ON channel_messages
    (channel_id, author_task_id, trigger_id, coalesce(reply_to, ''), text);
CREATE INDEX IF NOT EXISTS channel_messages_author
  ON channel_messages (author_task_id);

-- What each instance was given of a channel.
CREATE TABLE IF NOT EXISTS channel_reads (
  channel_id     TEXT NOT NULL REFERENCES channels (id),
  task_id        TEXT NOT NULL,
  context        TEXT NOT NULL,
  given          INTEGER NOT NULL,
  before_seq     INTEGER NOT NULL,
  shown          INTEGER NOT NULL,
  replies        INTEGER NOT NULL,
  replies_read   INTEGER NOT NULL,
  delivery       INTEGER,
  line_turn      TEXT,
  line_tool_call INTEGER,
  PRIMARY KEY (channel_id, task_id),
  CHECK ((line_turn IS NULL) = (line_tool_call IS NULL))
);

CREATE TRIGGER IF NOT EXISTS channels_kept
  BEFORE DELETE ON channels
  BEGIN SELECT RAISE(ABORT, 'a channel is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS channels_fixed
  BEFORE UPDATE ON channels
  BEGIN SELECT RAISE(ABORT, 'a channel never changes'); END;
CREATE TRIGGER IF NOT EXISTS channels_not_replaced
  BEFORE INSERT ON channels
  WHEN EXISTS (SELECT 1 FROM channels WHERE id = NEW.id)
  BEGIN SELECT RAISE(ABORT, 'a channel is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS channel_messages_kept
  BEFORE DELETE ON channel_messages
  BEGIN SELECT RAISE(ABORT, 'a channel message is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS channel_messages_fixed
  BEFORE UPDATE ON channel_messages
  BEGIN SELECT RAISE(ABORT, 'a channel message never changes'); END;
CREATE TRIGGER IF NOT EXISTS channel_messages_not_replaced
  BEFORE INSERT ON channel_messages
  WHEN EXISTS (SELECT 1 FROM channel_messages
    WHERE id = NEW.id
      OR (channel_id = NEW.channel_id AND seq = NEW.seq)
      OR (channel_id = NEW.channel_id
        AND author_task_id = NEW.author_task_id
        AND trigger_id = NEW.trigger_id
        AND coalesce(reply_to, '') = coalesce(NEW.reply_to, '')
        AND text = NEW.text))
  BEGIN SELECT RAISE(ABORT, 'a channel message is never replaced'); END;
CREATE TRIGGER IF NOT EXISTS channel_reads_kept
  BEFORE DELETE ON channel_reads
  BEGIN SELECT RAISE(ABORT, 'a read state is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS channel_reads_key_fixed
  BEFORE UPDATE ON channel_reads
  WHEN NEW.channel_id IS NOT OLD.channel_id OR NEW.task_id IS NOT OLD.task_id
  BEGIN SELECT RAISE(ABORT, 'a read state stays of its instance'); END;
CREATE TRIGGER IF NOT EXISTS channel_reads_not_replaced
  BEFORE INSERT ON channel_reads
  WHEN EXISTS (SELECT 1 FROM channel_reads
    WHERE channel_id = NEW.channel_id AND task_id = NEW.task_id)
  BEGIN SELECT RAISE(ABORT, 'a read state is never replaced'); END;
`;

/** Idempotent: it may run on a fresh file right after the core schema. */
export const CHANNELS_MIGRATION: Migration = {
  version: 34,
  up: (db) => {
    db.exec(CHANNELS_SQL);
  },
};
