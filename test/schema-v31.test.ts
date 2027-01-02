// Core schema 31: tasks carry a taint mark. A file at version 30 upgrades.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDatabase } from "../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { aTask } from "./core/fakes/a-task.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "schema-v31-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const names = (db: Database.Database) =>
  (db.pragma("table_info(tasks)") as { name: string }[]).map((c) => c.name);

it("reads a task's mark as a tainted thread", () => {
  const store = new SqliteDatabase(join(dir, "marked.db"));
  const task = aTask({ id: "t_1" });
  store.tasks.add(task);
  expect(store.threadTainted("task:t_1")).toBe(false);
  store.tasks.save({ ...task, tainted: true });
  expect(store.threadTainted("task:t_1")).toBe(true);
  store.close();
});

it("adds tasks.tainted to a file at version 30", () => {
  const path = join(dir, "v30.db");
  const old = openDatabase(path);
  if (names(old).includes("tainted")) {
    old.exec("ALTER TABLE tasks DROP COLUMN tainted");
  }
  old.pragma("user_version = 30");
  old.close();

  const db = openDatabase(path);
  expect(names(db)).toContain("tainted");
  expect(db.pragma("user_version", { simple: true })).toBe(34);
  db.close();
});
