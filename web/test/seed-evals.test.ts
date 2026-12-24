import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { seedEvals } from "../../scripts/seed-evals.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";
import {
  calibrationRows,
  labelQueue,
} from "../../src/features/evals/app/labels.ts";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the evals demo seed", () => {
  it("spreads tasks over six weeks, rates some, and records three runs", () => {
    dir = mkdtempSync(join(tmpdir(), "seed-evals-"));
    const path = join(dir, "agents.db");
    const store = new SqliteStore(path);
    seedEvals(store, path);
    // One calibrated judge and one that is not yet, and a queue with disagreements.
    const rows = calibrationRows({ store: store.evals });
    const overall = rows.find((r) => r.rubric === "overall");
    const covers = rows.find((r) => r.rubric === "covers-request");
    expect(overall?.calibrated).toBe(true);
    expect(overall?.n).toBeGreaterThanOrEqual(20);
    expect(covers?.calibrated).toBe(false);
    expect(covers?.n).toBe(12);
    const queue = labelQueue({
      store: store.evals,
      ids: { uuid: () => "x" },
      clock: { now: () => Date.now() },
      hasRubric: () => true,
    });
    expect(queue.filter((i) => i.disagrees).length).toBeGreaterThanOrEqual(3);
    expect(queue.length).toBeGreaterThan(20);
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
        db
          .prepare(
            "SELECT count(*) AS n FROM eval_results WHERE run_id IS NOT NULL",
          )
          .get() as { n: number }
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

  it("holds an open, an investigating and a closed report, one closed report of the human and one with markup", () => {
    dir = mkdtempSync(join(tmpdir(), "seed-evals-"));
    const path = join(dir, "agents.db");
    const store = new SqliteStore(path);
    seedEvals(store, path);
    const reports = store.evals.reports({ limit: 50 });
    const statuses = new Set(reports.map((r) => r.status));
    expect([...statuses].sort()).toEqual(["closed", "investigating", "open"]);
    expect(
      reports.some((r) => r.status === "closed" && r.reporter === "human"),
    ).toBe(true);
    expect(
      reports.some((r) => r.status === "closed" && r.reporter !== "human"),
    ).toBe(true);
    expect(reports.some((r) => r.what.includes("<b>x</b> and **x**"))).toBe(
      true,
    );
    store.close();
  });
});
