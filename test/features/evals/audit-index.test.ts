// The audit table is read by message_id (the scorecard counts gate denials per
// task), so it has an index on it, also in databases created before it existed.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SCORECARD_FACTS_SQL } from "../../../src/features/evals/adapters/sqlite.ts";

type Db = Database.Database;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-audit-index-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const indexes = (db: Db, table: string): string[] =>
  (db.pragma(`index_list(${table})`) as { name: string }[]).map((i) => i.name);

describe("the audit message_id index", () => {
  it("is on a fresh database", () => {
    const db = openDatabase(":memory:");
    expect(indexes(db, "audit")).toContain("audit_message");
    db.close();
  });

  it("comes back when a database that lacks it is opened again", () => {
    const file = join(root, "agents.db");
    const first = openDatabase(file);
    first.exec("DROP INDEX IF EXISTS audit_message");
    expect(indexes(first, "audit")).not.toContain("audit_message");
    first.close();
    const again = openDatabase(file);
    expect(indexes(again, "audit")).toContain("audit_message");
    again.close();
  });

  it.each([
    ["an agent", { id: "builder", team: 0, since: null }],
    ["a team", { id: "dev", team: 1, since: "2026-12-01T00:00:00.000Z" }],
  ])(
    "is used by the facts query of %s, with no automatic index on audit",
    (_, params) => {
      expect(SCORECARD_FACTS_SQL).toBeTypeOf("string");
      const db = openDatabase(":memory:");
      const plan = db
        .prepare(`EXPLAIN QUERY PLAN ${SCORECARD_FACTS_SQL}`)
        .all(params) as { detail: string }[];
      const details = plan.map((p) => p.detail);
      // The query names audit `a`; automatic indexes on the tree CTE are not its.
      expect(
        details.filter((d) => /^SEARCH a USING AUTOMATIC/.test(d)),
      ).toEqual([]);
      expect(details.some((d) => d.includes("audit_message"))).toBe(true);
      db.close();
    },
  );
});
