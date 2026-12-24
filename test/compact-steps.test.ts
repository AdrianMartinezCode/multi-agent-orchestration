// The one-time repair of stored steps (slow-steps plan, piece 2): only `serve`,
// once it holds the database lock, strips decision.detail from old tool_call
// steps and vacuums; opening the store never does (test/server-lock.test.ts
// holds the ordering).
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repairSteps } from "../src/adapters/sqlite/compact-steps.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "compact-steps-"));
  path = join(dir, "agents.db");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const FLAG = "steps-repair";

/** A tool_call step as old code stored it: the whole gate result in decision. */
function oldStep(i: number, traceBytes: number): string {
  return JSON.stringify({
    id: `call-${i}`,
    name: "Bash",
    args: { command: `echo ${i}` },
    result: "ok",
    decision: {
      decision: "deny",
      rule: "r1",
      detail: { trace: "t".repeat(traceBytes), facts: [i] },
    },
  });
}

/** Seeds `n` old tool_call rows with detail, one without detail, one model_call. */
function seed(db: Database.Database, n: number, traceBytes: number): void {
  const insert = db.prepare(
    "INSERT INTO turn_steps (message_id, seq, kind, data_json) VALUES (?, ?, ?, ?)",
  );
  for (let i = 0; i < n; i++) {
    insert.run(`m${i}`, 0, "tool_call", oldStep(i, traceBytes));
  }
  insert.run(
    "plain",
    0,
    "tool_call",
    JSON.stringify({
      name: "Read",
      args: {},
      decision: { decision: "allow", rule: "r2" },
    }),
  );
  insert.run(
    "plain",
    1,
    "model_call",
    JSON.stringify({ round: 1, text: "hi", detail: "keep me" }),
  );
}

const dataOf = (db: Database.Database, id: string, seq = 0) =>
  JSON.parse(
    (
      db
        .prepare(
          "SELECT data_json FROM turn_steps WHERE message_id = ? AND seq = ?",
        )
        .get(id, seq) as { data_json: string }
    ).data_json,
  );

const flag = (db: Database.Database): unknown => {
  const row = db
    .prepare("SELECT value_json FROM settings WHERE key = ?")
    .get(FLAG) as { value_json: string } | undefined;
  return row === undefined ? undefined : JSON.parse(row.value_json);
};

const diskSize = (p: string): number =>
  [p, `${p}-wal`].reduce((sum, f) => {
    try {
      return sum + statSync(f).size;
    } catch {
      return sum;
    }
  }, 0);

function collect(): { lines: string[]; log: (l: string) => void } {
  const lines: string[] = [];
  return { lines, log: (l) => lines.push(l) };
}

describe("the steps repair", () => {
  it("opening the store leaves rows and the pending state alone, the server's repair strips them", () => {
    const first = openDatabase(path);
    seed(first, 3, 2000);
    first.close();

    const store = new SqliteStore(path);
    store.close();
    const cliDb = openDatabase(path);
    expect(dataOf(cliDb, "m0").decision.detail).toBeDefined();
    expect(flag(cliDb)).toBeUndefined();
    cliDb.close();

    const serve = collect();
    const repairing = new SqliteStore(path);
    repairing.repairSteps(serve.log);
    repairing.close();
    const db = openDatabase(path);
    for (let i = 0; i < 3; i++) {
      expect(dataOf(db, `m${i}`)).toEqual({
        id: `call-${i}`,
        name: "Bash",
        args: { command: `echo ${i}` },
        result: "ok",
        decision: { decision: "deny", rule: "r1" },
      });
    }
    expect(dataOf(db, "plain", 0)).toEqual({
      name: "Read",
      args: {},
      decision: { decision: "allow", rule: "r2" },
    });
    // Not a tool_call: untouched even though it has a detail key.
    expect(dataOf(db, "plain", 1)).toEqual({
      round: 1,
      text: "hi",
      detail: "keep me",
    });
    expect(flag(db)).toBe("done");
    expect(serve.lines.length).toBeGreaterThan(1);
    expect(serve.lines[0]).toMatch(/steps repair/);
    expect(serve.lines.join("\n")).toMatch(/VACUUM/);
    db.close();
  });

  it("a second repair logs nothing and does nothing", () => {
    const first = openDatabase(path);
    seed(first, 2, 500);
    repairSteps(first, { log: () => {} });

    const again = collect();
    repairSteps(first, { log: again.log });
    expect(again.lines).toEqual([]);
    expect(flag(first)).toBe("done");
    first.close();
  });

  it("the store's repair logs a failure and does not throw", () => {
    const store = new SqliteStore(path);
    const lines: string[] = [];
    store.close();
    store.repairSteps((l) => lines.push(l));
    expect(lines).toEqual([expect.stringMatching(/^steps repair stopped: /)]);
  });

  it("a fresh database neither vacuums nor logs", () => {
    const fresh = collect();
    let vacuums = 0;
    const db = openDatabase(path);
    repairSteps(db, {
      log: fresh.log,
      vacuum: () => {
        vacuums++;
      },
    });
    expect(fresh.lines).toEqual([]);
    expect(vacuums).toBe(0);
    db.close();
  });

  it("a busy VACUUM is logged as postponed, never thrown, and the repair stays pending", () => {
    const db = openDatabase(path);
    seed(db, 3, 500);
    const other = new Database(path);
    const busy = collect();
    repairSteps(db, {
      log: busy.log,
      vacuum: (d) => {
        // A real write lock held by a second connection, a short wait.
        other.exec("BEGIN IMMEDIATE");
        d.pragma("busy_timeout = 50");
        d.exec("VACUUM");
      },
    });
    other.exec("ROLLBACK");
    other.close();
    expect(busy.lines.some((l) => l.startsWith("VACUUM postponed:"))).toBe(
      true,
    );
    expect(flag(db)).not.toBe("done");
    expect(flag(db)).toBe("vacuum-pending");
    // The strip was kept.
    expect(dataOf(db, "m0").decision.detail).toBeUndefined();

    // The next serve open finishes with the VACUUM, without a second strip.
    db.close();
    const next = collect();
    const reopened = openDatabase(path);
    repairSteps(reopened, { log: next.log });
    expect(flag(reopened)).toBe("done");
    expect(next.lines.join("\n")).toMatch(/VACUUM/);
    reopened.close();
  });

  it("makes the file on disk, db plus wal, smaller", () => {
    const db = openDatabase(path);
    // Steps far larger than the empty schema, which every new table makes
    // bigger, so the ratio below measures the repair.
    seed(db, 6, 1_000_000);
    const before = diskSize(path);
    expect(before).toBeGreaterThan(2_000_000);
    repairSteps(db, { log: () => {}, batchSize: 2 });
    const after = diskSize(path);
    expect(after).toBeLessThan(before / 10);
    expect(flag(db)).toBe("done");
    db.close();
  });

  it("an interrupted strip keeps its progress and the next open finishes it", () => {
    const db = openDatabase(path);
    seed(db, 6, 1000);
    let batches = 0;
    expect(() =>
      repairSteps(db, {
        log: () => {},
        batchSize: 2,
        afterBatch: () => {
          if (++batches === 1) throw new Error("killed");
        },
      }),
    ).toThrow("killed");
    expect(flag(db)).not.toBe("done");
    const remaining = (
      db
        .prepare(
          "SELECT count(*) AS n FROM turn_steps WHERE kind = 'tool_call' AND json_type(data_json, '$.decision.detail') IS NOT NULL",
        )
        .get() as { n: number }
    ).n;
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThan(6);
    db.close();

    const resumed = openDatabase(path);
    repairSteps(resumed, { log: () => {} });
    for (let i = 0; i < 6; i++) {
      expect(dataOf(resumed, `m${i}`).decision).toEqual({
        decision: "deny",
        rule: "r1",
      });
    }
    expect(flag(resumed)).toBe("done");
    resumed.close();
  });
});
