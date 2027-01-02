// Core schema 19 (ADR 0153): the audit table records the gate's detail, traces
// and settings have their own tables. An old file upgrades and keeps its rows.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CORE_SCHEMA_VERSION,
  openDatabase,
} from "../src/adapters/out/sqlite/schema.ts";

const AUDIT_COLUMNS = [
  "facts_json",
  "base_decision",
  "base_rule",
  "layer",
  "rules_version",
  "trace_id",
];

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "schema-v19-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const names = (db: Database.Database, table: string) =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

describe("core schema version 19", () => {
  it("was passed by the core version 31", () => {
    expect(CORE_SCHEMA_VERSION).toBe(31);
  });

  it("upgrades a v18 file: new columns null on old rows, new tables, rows kept", () => {
    const path = join(dir, "v18.db");
    const old = new Database(path);
    old.exec(
      `CREATE TABLE audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL,
        action TEXT NOT NULL, args_json TEXT NOT NULL, decision TEXT NOT NULL,
        rule TEXT NOT NULL, message_id TEXT, created_at TEXT NOT NULL)`,
    );
    old.exec(
      `INSERT INTO audit (agent, action, args_json, decision, rule, created_at)
       VALUES ('builder', 'tool:Bash', '{}', 'allow', 'bash_allowed/2', 'x')`,
    );
    old.pragma("user_version = 18");
    old.close();

    const db = openDatabase(path);
    // The feature migrations of evals (versions 20, 21 and 22) run after the core schema.
    expect(db.pragma("user_version", { simple: true })).toBe(34);
    for (const c of AUDIT_COLUMNS) expect(names(db, "audit")).toContain(c);
    const row = db.prepare("SELECT * FROM audit").get() as Record<
      string,
      unknown
    >;
    expect(row.rule).toBe("bash_allowed/2");
    for (const c of AUDIT_COLUMNS) expect(row[c]).toBeNull();
    expect(names(db, "gate_traces")).toEqual([
      "id",
      "audit_seq",
      "created_at",
      "size",
      "trace_gz",
    ]);
    expect(names(db, "settings")).toEqual(["key", "value_json", "updated_at"]);
    db.close();
  });

  it("opens a second time unchanged", () => {
    const path = join(dir, "twice.db");
    openDatabase(path).close();
    const db = openDatabase(path);
    expect(db.pragma("user_version", { simple: true })).toBe(34);
    db.close();
  });

  it("gives a fresh file the same audit columns", () => {
    const db = openDatabase(join(dir, "fresh.db"));
    for (const c of AUDIT_COLUMNS) expect(names(db, "audit")).toContain(c);
    db.close();
  });
});
