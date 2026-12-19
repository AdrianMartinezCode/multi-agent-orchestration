import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { seedEvals } from "../../scripts/seed-evals.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the evals demo seed", () => {
  it("spreads tasks over six weeks, rates some, and records three runs", () => {
    dir = mkdtempSync(join(tmpdir(), "seed-evals-"));
    const path = join(dir, "agents.db");
    const store = new SqliteStore(path);
    seedEvals(store, path);
    store.close();
    const db = new Database(path, { readonly: true });
    const built = db
      .prepare(
        "SELECT count(*) AS n, min(created_at) AS first FROM tasks WHERE agent = 'builder' AND requested_by = 'human'",
      )
      .get() as { n: number; first: string };
    expect(built.n).toBe(46);
    expect(Date.now() - Date.parse(built.first)).toBeGreaterThan(
      30 * 86_400_000,
    );
    expect(
      (db.prepare("SELECT count(*) AS n FROM feedback").get() as { n: number })
        .n,
    ).toBeGreaterThan(10);
    expect(
      (db.prepare("SELECT count(*) AS n FROM eval_runs").get() as { n: number })
        .n,
    ).toBe(3);
    // Every trial has its check, its policy grade and a `trial` roll-up.
    expect(
      (
        db.prepare("SELECT count(*) AS n FROM eval_results").get() as {
          n: number;
        }
      ).n,
    ).toBe(45);
    expect(
      (
        db
          .prepare(
            "SELECT count(*) AS n FROM eval_results WHERE dimension = 'trial'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(15);
    db.close();
  });
});
