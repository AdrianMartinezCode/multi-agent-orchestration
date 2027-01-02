import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { Task } from "../src/core/task/domain/model/task.ts";
import { TASK_STATES } from "../src/core/task/domain/model/task-state.ts";
import { seedTask } from "./support/seed-task.ts";

let dir: string;
let path: string;
let store: SqliteDatabase;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tasks-test-"));
  path = join(dir, "agents.db");
  store = new SqliteDatabase(path);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const newTask = () =>
  seedTask(store.tasks, {
    agent: "researcher",
    requestedBy: "external:term",
    input: "compare X and Y",
  });

describe("task state machine", () => {
  it("allows only A2A moves and never leaves a final state", () => {
    const allowed = TASK_STATES.flatMap((from) =>
      TASK_STATES.filter((to) => Task.canMove(from, to)).map(
        (to) => `${from}>${to}`,
      ),
    );
    expect(allowed).toEqual([
      "submitted>working",
      "submitted>failed",
      "submitted>canceled",
      "working>input-required",
      "working>completed",
      "working>failed",
      "working>canceled",
      "input-required>working",
      "input-required>failed",
      "input-required>canceled",
    ]);
  });
});

/** `tasks` as it was at version 28, with no effort or notifies_caller. */
const OLD_TASKS = `CREATE TABLE tasks (
  id TEXT PRIMARY KEY, agent TEXT NOT NULL, requested_by TEXT NOT NULL,
  parent_task_id TEXT, thread TEXT NOT NULL, reply_thread TEXT, cause TEXT,
  input TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN
    ('submitted', 'working', 'input-required', 'completed', 'failed', 'canceled')),
  result TEXT, error TEXT, budget_usd REAL, workspace TEXT, team TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`;

describe("SqliteTaskRepository", () => {
  it("adds effort and notifies_caller to a version 28 database", () => {
    store.close();
    const old = new Database(path);
    old.exec(`DROP TABLE tasks; ${OLD_TASKS};
      INSERT INTO tasks (id, agent, requested_by, thread, input, state,
        created_at, updated_at)
      VALUES ('t_old', 'researcher', 'human', 'task:t_old', 'x', 'submitted',
        '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`);
    old.pragma("user_version = 28");
    old.close();

    store = new SqliteDatabase(path);

    const db = new Database(path, { readonly: true });
    const columns = db.pragma("table_info(tasks)");
    const version = db.pragma("user_version", { simple: true });
    db.close();
    expect(columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "effort", type: "TEXT", notnull: 0 }),
        expect.objectContaining({
          name: "notifies_caller",
          type: "INTEGER",
          notnull: 1,
          dflt_value: "1",
        }),
      ]),
    );
    expect(version).toBe(34);
    const row = store.tasks.get("t_old");
    expect(row).toMatchObject({ id: "t_old", input: "x" });
    expect(row).not.toHaveProperty("effort");
    expect(row).not.toHaveProperty("notifiesCaller");
  });

  it("adds requested_budget_usd to a database already at version 29", () => {
    store.close();
    const old = new Database(path);
    old.exec(`DROP TABLE tasks; ${OLD_TASKS};
      ALTER TABLE tasks ADD COLUMN effort TEXT;
      ALTER TABLE tasks ADD COLUMN notifies_caller INTEGER NOT NULL DEFAULT 1`);
    old.pragma("user_version = 29");
    old.close();

    store = new SqliteDatabase(path);

    const db = new Database(path, { readonly: true });
    const columns = db.pragma("table_info(tasks)");
    const version = db.pragma("user_version", { simple: true });
    db.close();
    expect(columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "requested_budget_usd",
          type: "REAL",
          notnull: 0,
        }),
      ]),
    );
    expect(version).toBe(34);
  });

  it("keeps a task's cost and events across a reopen", () => {
    const a = newTask();
    store.tasks.addCost(a.id, 0.25);
    store.tasks.addCost(a.id, 0.5);
    store.close();
    store = new SqliteDatabase(path);
    expect(store.tasks.get(a.id)?.costUsd).toBe(0.75);
    expect(store.tasks.events(a.id)).toHaveLength(1);
  });
});
