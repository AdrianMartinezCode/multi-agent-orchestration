// What only the SQLite store promises: its tables, its refusals and its file.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { CHANNELS_MIGRATION } from "../../../src/features/channels/adapters/out/sqlite/migration.ts";
import { SqliteChannelRepository } from "../../../src/features/channels/adapters/out/sqlite/sqlite-channel.repository.ts";
import { Channel } from "../../../src/features/channels/domain/model/channel.ts";
import type { ReadState } from "../../../src/features/channels/domain/model/pending.ts";
import type { NewPost } from "../../../src/features/channels/ports/out/channel.repository.ts";

const TABLES = ["channels", "channel_messages", "channel_reads"] as const;

const ofTask = Channel.of({ kind: "task", taskId: "owner" });
const ofRun = Channel.of({ kind: "run", runId: "r1" });

const state: ReadState = {
  context: "session-1",
  given: 1,
  before: 0,
  shown: 0,
  replies: 0,
  repliesRead: 0,
  delivery: null,
  line: null,
};

function newPost(id: string, channel: Channel = ofTask): NewPost {
  return {
    channel,
    trigger: `trigger-${id}`,
    message: {
      id,
      channelId: channel.id,
      replyTo: null,
      authorTaskId: "t1",
      authorAgent: "builder",
      text: `Message ${id}`,
      tainted: false,
      createdAt: `2026-01-01T00:00:0${id.at(-1)}.000Z`,
    },
  };
}

const rows = (db: Database.Database, table: string) =>
  db.prepare(`SELECT * FROM ${table}`).all();

const tablesOf = (db: Database.Database) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .pluck()
    .all();

describe("SqliteChannelRepository", () => {
  let db: Database.Database;
  let repo: SqliteChannelRepository;

  beforeEach(() => {
    db = openDatabase(":memory:");
    CHANNELS_MIGRATION.up(db);
    repo = new SqliteChannelRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it.each([
    ["a task", ofTask, "task", "owner"],
    ["a run", ofRun, "run", "r1"],
  ])(
    "makes the channel of %s with its first message only",
    async (_name, channel, kind, ownerId) => {
      const first = newPost("m1", channel);
      await repo.post(first);
      await repo.post(newPost("m2", channel));

      expect(rows(db, "channels")).toEqual([
        {
          id: channel.id,
          owner_kind: kind,
          owner_id: ownerId,
          opened_at: first.message.createdAt,
        },
      ]);
    },
  );

  describe("its rows", () => {
    beforeEach(async () => {
      await repo.post(newPost("m1"));
      await repo.saveReadState(ofTask.id, "t2", state, null);
    });

    it.each(TABLES)("are never deleted from %s", (table) => {
      const stored = rows(db, table);

      expect(() => db.prepare(`DELETE FROM ${table}`).run()).toThrow();
      expect(rows(db, table)).toEqual(stored);
    });

    it.each(TABLES)("are never replaced by an insert into %s", (table) => {
      const stored = rows(db, table);

      expect(() =>
        db
          .prepare(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`)
          .run(),
      ).toThrow();
      expect(rows(db, table)).toEqual(stored);
    });

    it("keep a message when another id is inserted at its number", () => {
      const stored = rows(db, "channel_messages");

      expect(() =>
        db
          .prepare(
            `INSERT OR REPLACE INTO channel_messages
               (id, channel_id, seq, reply_to, author_task_id, author_agent,
                trigger_id, text, tainted, created_at)
             SELECT 'another', channel_id, seq, reply_to, author_task_id,
                    author_agent, trigger_id, 'Changed', tainted, created_at
             FROM channel_messages`,
          )
          .run(),
      ).toThrow();
      expect(rows(db, "channel_messages")).toEqual(stored);
    });

    it.each([
      ["channels", "owner_id = 'another'"],
      ["channel_messages", "text = 'Changed'"],
    ])("of %s never change", (table, change) => {
      const stored = rows(db, table);

      expect(() => db.prepare(`UPDATE ${table} SET ${change}`).run()).toThrow();
      expect(rows(db, table)).toEqual(stored);
    });

    it.each(["channel_id", "task_id"])(
      "of channel_reads keep their %s",
      (column) => {
        const stored = rows(db, "channel_reads");

        expect(() =>
          db.prepare(`UPDATE channel_reads SET ${column} = 'another'`).run(),
        ).toThrow();
        expect(rows(db, "channel_reads")).toEqual(stored);
      },
    );
  });
});

describe("CHANNELS_MIGRATION", () => {
  it("creates the tables of the channels on the schema before it", () => {
    const db = openDatabase(":memory:");
    // Also once the feature is registered and opening makes them; children first.
    for (const table of TABLES.toReversed()) {
      db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const table of TABLES) expect(tablesOf(db)).not.toContain(table);

    CHANNELS_MIGRATION.up(db);

    for (const table of TABLES) expect(tablesOf(db)).toContain(table);
    db.close();
  });

  it("may run again and keeps the stored rows", async () => {
    const db = openDatabase(":memory:");
    CHANNELS_MIGRATION.up(db);
    const repo = new SqliteChannelRepository(db);
    await repo.post(newPost("m1"));
    await repo.saveReadState(ofTask.id, "t2", state, null);
    const stored = TABLES.map((table) => rows(db, table));

    CHANNELS_MIGRATION.up(db);

    expect(TABLES.map((table) => rows(db, table))).toEqual(stored);
    db.close();
  });
});

describe("a channel store in a file", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "channels-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps messages and read states when it is opened again", async () => {
    const open = () => {
      const db = openDatabase(join(dir, "store.db"));
      CHANNELS_MIGRATION.up(db);
      return { db, repo: new SqliteChannelRepository(db) };
    };
    const first = open();
    const { message } = await first.repo.post(newPost("m1"));
    await first.repo.saveReadState(ofTask.id, "t2", state, null);
    first.db.close();

    const again = open();

    expect(await again.repo.messages(ofTask.id)).toEqual([message]);
    expect(await again.repo.readState(ofTask.id, "t2")).toEqual(state);
    again.db.close();
  });
});
