// What only the SQLite store of runs does: its tables refuse to lose or rewrite
// rows, its writes join a transaction, a broken state is reported, and an old
// database gets the tables.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { DomainError } from "../../../src/core/shared/domain.error.ts";
import {
  SqliteRunRepository,
  USE_OF_SHAPES,
} from "../../../src/features/workflows/adapters/out/sqlite/sqlite-run.repository.ts";
import { SqliteShapeRepository } from "../../../src/features/workflows/adapters/out/sqlite/sqlite-shape.repository.ts";
import { UnreadableRunError } from "../../../src/features/workflows/domain/errors/unreadable-run.error.ts";
import { persistent } from "./support/shapes.ts";
import { attempt, graphRevision, storedRun } from "./support/stored-runs.ts";

const RUNS = "workflow_runs";
const GRAPHS = "workflow_run_graphs";
const ATTEMPTS = "workflow_run_attempts";

let dir: string;
let path: string;
let db: ReturnType<typeof openDatabase>;
let repo: SqliteRunRepository;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runs-test-"));
  path = join(dir, "agents.db");
  db = openDatabase(path);
  repo = new SqliteRunRepository(db);
});

// One read of the table for each kind of run and a grouping. No index of
// shape_id: every run is read either way.
it("reads the use of every shape in one statement", () => {
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${USE_OF_SHAPES}`).all();

  expect(plan.map((row) => (row as { detail: string }).detail)).toEqual([
    "CO-ROUTINE (subquery-2)",
    "COMPOUND QUERY",
    "LEFT-MOST SUBQUERY",
    "SCAN workflow_runs",
    "UNION ALL",
    "SCAN workflow_runs",
    "SCAN (subquery-2)",
    "USE TEMP B-TREE FOR GROUP BY",
  ]);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const open = (id: string) => repo.open(storedRun({ id }), graphRevision(id, 0));
const rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
const run = (sql: string) => () => db.prepare(sql).run();

it("keeps what an attempt says of approvals and reminders", () => {
  open("r1");
  const yes = true as const;
  const extra = { askedRule: "r", approved: yes, ownerReminded: yes };
  repo.addAttempt(attempt({ state: "running", ...extra }));
  expect(repo.attempts("r1")).toMatchObject([extra]);
});

describe("the tables of runs", () => {
  beforeEach(() => {
    open("r1");
    open("r2");
    for (const [tried, id] of [
      [1, "k1"],
      [2, "k2"],
    ] as const) {
      repo.addAttempt(
        attempt({ try: tried, state: "running", by: { kind: "task", id } }),
      );
    }
    repo.addAttempt(attempt({ node: "b", state: "ended" }));
  });

  const replaced = (table: string) =>
    `INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`;

  it.each([
    ["a delete of a run", RUNS, `DELETE FROM ${RUNS}`],
    ["a delete of a graph", GRAPHS, `DELETE FROM ${GRAPHS}`],
    ["a delete of an attempt", ATTEMPTS, `DELETE FROM ${ATTEMPTS}`],
    ["an update of a graph", GRAPHS, `UPDATE ${GRAPHS} SET why = 'x'`],
    [
      "an update of an ended attempt",
      ATTEMPTS,
      `UPDATE ${ATTEMPTS} SET state = 'running' WHERE state = 'ended'`,
    ],
    ["a replacement of a run", RUNS, replaced(RUNS)],
    ["a replacement of a graph", GRAPHS, replaced(GRAPHS)],
    ["a replacement of an attempt", ATTEMPTS, replaced(ATTEMPTS)],
    [
      "a task on two attempts",
      ATTEMPTS,
      `UPDATE ${ATTEMPTS} SET task_id = 'k1' WHERE task_id = 'k2'`,
    ],
    [
      "a task taken over by UPDATE OR REPLACE",
      ATTEMPTS,
      `UPDATE OR REPLACE ${ATTEMPTS} SET task_id = 'k1' WHERE task_id = 'k2'`,
    ],
    [
      "a run that takes the id of another",
      RUNS,
      `UPDATE OR REPLACE ${RUNS} SET id = 'r1' WHERE id = 'r2'`,
    ],
    [
      "a new id for a run",
      RUNS,
      `UPDATE OR REPLACE ${RUNS} SET id = 'r9' WHERE id = 'r2'`,
    ],
    [
      "an attempt that takes the key of another",
      ATTEMPTS,
      `UPDATE OR REPLACE ${ATTEMPTS} SET try = 1 WHERE task_id = 'k2'`,
    ],
    ...["run_id = 'r2'", "node = 'z'", "execution = 2", "item = 0"].map(
      (set): [string, string, string] => [
        `an attempt whose key changes (${set})`,
        ATTEMPTS,
        `UPDATE OR REPLACE ${ATTEMPTS} SET ${set} WHERE task_id = 'k2'`,
      ],
    ),
  ])("refuse %s", (_, table, sql) => {
    const before = rows(table);
    expect(before.length).toBeGreaterThan(1);
    expect(run(sql)).toThrow();
    expect(rows(table)).toEqual(before);
  });

  it("refuse an attempt inserted twice, without an item", () => {
    const columns = db.pragma(`table_info(${ATTEMPTS})`) as {
      name: string;
      type: string;
      pk: number;
    }[];
    // A number that SQLite gives a row itself is not part of what is inserted.
    const keys = columns.filter((c) => c.pk > 0);
    const own = keys.length === 1 && keys[0]?.type === "INTEGER" && keys[0];
    const names = columns
      .filter((c) => c !== own)
      .map((c) => `"${c.name}"`)
      .join(", ");
    const before = rows(ATTEMPTS);
    expect(
      run(`INSERT INTO ${ATTEMPTS} (${names})
        SELECT ${names} FROM ${ATTEMPTS} WHERE node = 'b'`),
    ).toThrow();
    expect(rows(ATTEMPTS)).toEqual(before);
  });
});

describe("a write inside a transaction that fails", () => {
  const failing = (write: () => void) => {
    expect(
      db.transaction(() => {
        write();
        throw new Error("later");
      }),
    ).toThrow("later");
  };

  it("leaves no run of open", () => {
    failing(() => open("r1"));
    expect(rows(RUNS)).toEqual([]);
    expect(rows(GRAPHS)).toEqual([]);
  });

  it("leaves the run as it was before save", () => {
    open("r1");
    failing(() => repo.save(storedRun({ status: "canceled" })));
    expect(repo.get("r1")).toStrictEqual(storedRun());
  });

  it("leaves no attempt of addAttempt", () => {
    open("r1");
    failing(() => repo.addAttempt(attempt()));
    expect(repo.attempts("r1")).toEqual([]);
  });
});

describe.each(["{broken", '{"revision":0}'])(
  "a run whose state is %s",
  (state) => {
    beforeEach(() => {
      open("r1");
      open("r2");
      db.prepare(`UPDATE ${RUNS} SET state = ? WHERE id = 'r1'`).run(state);
    });

    it("throws UnreadableRunError from get, with the run id", () => {
      let thrown: unknown;
      try {
        repo.get("r1");
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UnreadableRunError);
      expect(thrown).not.toBeInstanceOf(DomainError);
      expect(thrown).toMatchObject({ runId: "r1" });
    });

    it("is still listed, and another run still reads", () => {
      for (const found of [
        repo.list({ limit: 10 }),
        repo.openRuns(),
        repo.ofOwnerTask("t1"),
      ]) {
        expect(found.map((r) => r.id).sort()).toEqual(["r1", "r2"]);
      }
      expect(repo.get("r2")).toStrictEqual(storedRun({ id: "r2" }));
    });
  },
);

describe("a database of version 30", () => {
  const schema = () =>
    db
      .prepare(
        `SELECT type, name, sql FROM sqlite_master
         WHERE tbl_name IN ('${RUNS}', '${GRAPHS}', '${ATTEMPTS}')
         ORDER BY type, name`,
      )
      .all();

  it("gets the tables of a fresh one at the newest version and keeps its data", () => {
    new SqliteShapeRepository(db).add(persistent());
    const fresh = schema();
    expect(fresh).not.toEqual([]);
    db.exec(`DROP TABLE ${ATTEMPTS};
      DROP TABLE ${GRAPHS};
      DROP TABLE ${RUNS};`);
    db.pragma("user_version = 30");
    db.close();

    db = openDatabase(path);
    expect(schema()).toEqual(fresh);
    expect(db.pragma("user_version", { simple: true })).toBe(34);
    expect(new SqliteShapeRepository(db).get("s1")).toEqual(persistent());
  });
});
