// What only the SQLite store of shapes does: its tables refuse to lose or
// rewrite rows, a broken graph is reported, and an old database gets them.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { DomainError } from "../../../src/core/shared/domain.error.ts";
import { SqliteShapeRepository } from "../../../src/features/workflows/adapters/out/sqlite/sqlite-shape.repository.ts";
import { UnreadableShapeError } from "../../../src/features/workflows/domain/errors/unreadable-shape.error.ts";
import { seedTask } from "../../support/seed-task.ts";
import { persistent } from "./support/shapes.ts";

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "shapes-test-"));
  path = join(dir, "agents.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the tables of shapes", () => {
  let db: ReturnType<typeof openDatabase>;
  let repo: SqliteShapeRepository;

  beforeEach(() => {
    db = openDatabase(path);
    repo = new SqliteShapeRepository(db);
    repo.add(persistent());
    repo.setSwitch(null, false);
  });

  afterEach(() => {
    db.close();
  });

  const run = (sql: string) => () => db.prepare(sql).run();
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();

  it.each([
    [
      "an update of a version",
      "workflow_shape_versions",
      "UPDATE workflow_shape_versions SET title = 'x'",
    ],
    [
      "a delete of a version",
      "workflow_shape_versions",
      "DELETE FROM workflow_shape_versions",
    ],
    ["a delete of a shape", "workflow_shapes", "DELETE FROM workflow_shapes"],
    [
      "a delete of a switch",
      "workflow_default_switches",
      "DELETE FROM workflow_default_switches",
    ],
    [
      "a replacement of a version",
      "workflow_shape_versions",
      "INSERT OR REPLACE INTO workflow_shape_versions SELECT * FROM workflow_shape_versions",
    ],
    [
      "a replacement of a shape",
      "workflow_shapes",
      "INSERT OR REPLACE INTO workflow_shapes SELECT * FROM workflow_shapes",
    ],
  ])("refuse %s", (_, table, sql) => {
    const before = rows(table);
    expect(before).toHaveLength(1);
    expect(run(sql)).toThrow();
    expect(rows(table)).toEqual(before);
  });

  const insertShape = (id: string, scope = "scope") =>
    run(`INSERT INTO workflow_shapes (id, name, scope, lifetime, status,
        top_task, system, from_shape, from_version, latest_version)
      SELECT '${id}', name, ${scope}, lifetime, status, top_task, system,
        from_shape, from_version, latest_version
      FROM workflow_shapes WHERE id = 's1'`);

  it("refuse a second shape with the same name in the scope", () => {
    expect(insertShape("s2")).toThrow(/UNIQUE/);
    expect(rows("workflow_shapes")).toHaveLength(1);
  });

  describe("with a graph that cannot be read", () => {
    beforeEach(() => {
      insertShape("bad", "'project:p1'")();
      run(`INSERT INTO workflow_shape_versions (shape_id, version, title,
          description, when_to_use, not_for, graph, origin_kind, origin_id,
          made_by_agent, made_by_task, made_at, tainted)
        SELECT 'bad', version, title, description, when_to_use, not_for,
          '{broken', origin_kind, origin_id, made_by_agent, made_by_task,
          made_at, tainted
        FROM workflow_shape_versions WHERE shape_id = 's1'`)();
    });

    it("throws UnreadableShapeError from get, with the id and version", () => {
      let thrown: unknown;
      try {
        repo.get("bad");
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UnreadableShapeError);
      expect(thrown).not.toBeInstanceOf(DomainError);
      expect(thrown).toMatchObject({ id: "bad", version: 1 });
    });

    it("finds the other shapes of the name and reports the unreadable one", () => {
      const found = repo.findByName("review-loop");
      expect(found.shapes).toEqual([persistent()]);
      expect(found.unreadable).toEqual([
        { id: "bad", version: 1, problem: expect.any(String) },
      ]);
    });

    it("still lists every shape", () => {
      expect(repo.list().map((s) => s.id)).toEqual(["s1", "bad"]);
    });
  });
});

describe("a database of version 29", () => {
  const TABLES = `('workflow_shapes', 'workflow_shape_versions', 'workflow_default_switches')`;
  const schema = (db: ReturnType<typeof openDatabase>) =>
    db
      .prepare(
        `SELECT type, name, sql FROM sqlite_master
         WHERE tbl_name IN ${TABLES} ORDER BY type, name`,
      )
      .all();

  it("gets the tables of a fresh one and keeps its data", () => {
    const store = new SqliteDatabase(path);
    seedTask(store.tasks, {
      agent: "researcher",
      requestedBy: "external:term",
      input: "compare X and Y",
    });
    store.close();

    const old = openDatabase(path);
    const fresh = schema(old);
    old.exec(`DROP TABLE workflow_shape_versions;
      DROP TABLE workflow_shapes;
      DROP TABLE workflow_default_switches;`);
    old.pragma("user_version = 29");
    old.close();

    const db = openDatabase(path);
    expect(schema(db)).toEqual(fresh);
    expect(db.pragma("user_version", { simple: true })).toBe(35);
    expect(db.prepare("SELECT input FROM tasks").all()).toEqual([
      { input: "compare X and Y" },
    ]);
    db.close();
  });
});
