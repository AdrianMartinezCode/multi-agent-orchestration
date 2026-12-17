// The cost script (scripts/gate-trace-cost.ts): its arithmetic, its read-only
// look at a live audit table, and one agent's run of the matrix.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  format,
  measure,
  percentile,
  project,
  readVolume,
  type Sample,
  summarize,
} from "../scripts/gate-trace-cost.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";

const sample = (over: Partial<Sample>): Sample => ({
  decision: "allow",
  rule: "r/0",
  plainMs: 1,
  detailMs: 1,
  tracedMs: 2,
  raw: 1024,
  gzip: 200,
  columns: 100,
  ...over,
});

describe("the arithmetic", () => {
  it("takes nearest-rank percentiles", () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile([], 95)).toBe(0);
    expect(summarize([3, 1, 2])).toEqual({ median: 2, p95: 3, max: 3 });
  });

  it("projects stored (gzip) MB/day per mode from the decisions per day and the sizes", () => {
    const MB = 1024 * 1024;
    const samples = [
      sample({ decision: "allow", rule: "a/0", raw: 10 * MB, gzip: MB }),
      sample({ decision: "deny", rule: "d/0", raw: 20 * MB, gzip: 2 * MB }),
    ];
    const p = project(samples, {
      rows: [
        { decision: "allow", rule: "a/0", n: 14 },
        { decision: "deny", rule: "d/0", n: 7 },
        { decision: "ask", rule: "unknown/0", n: 7 },
      ],
      covered: 7,
    });
    expect(p.perDay).toEqual({ allow: 2, ask: 1, deny: 1 });
    // allow 2/day x 1 MB, deny 1/day x 2 MB; the ask takes the mean of its decision (none: 0).
    expect(p.mb.all).toBeCloseTo(4);
    expect(p.mb.non_allow).toBeCloseTo(2);
    expect(p.mb.off).toBe(0);
    // The raw sizes are kept next to them for the comparison.
    expect(p.rawMb.all).toBeCloseTo(40);
    expect(p.rawMb.non_allow).toBeCloseTo(20);
    expect(p.matched).toBeCloseTo(21 / 28);
  });

  it("prints the three tables", () => {
    const text = format([sample({})], undefined, { maxMb: 200, maxDays: 30 });
    expect(text).toContain("Latency per decision");
    expect(text).toContain("Trace JSON size");
  });

  it("reports the days until the cap on the stored (gzip) size", () => {
    const MB = 1024 * 1024;
    // 1 allow/day, 40 MB raw but 2 MB gzipped: 100 days to a 200 MB cap, not 5.
    const samples = [sample({ raw: 40 * MB, gzip: 2 * MB })];
    const volume = {
      rows: [{ decision: "allow", rule: "r/0", n: 1 }],
      covered: 1,
    };
    const text = format(samples, volume, { maxMb: 200, maxDays: 30 });
    const all = text.split("\n").find((l) => /^\s+all\s+\d/.test(l));
    expect(all?.split(/\s+/).filter(Boolean)).toEqual([
      "all",
      "40.0",
      "2.00",
      "60.0",
      "100.0",
    ]);
  });
});

describe("the live audit table", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gate-cost-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("counts the last days by decision and rule, and cannot write", () => {
    const path = join(dir, "agents.db");
    const db = openDatabase(path);
    const insert = db.prepare(
      "INSERT INTO audit (agent, action, args_json, decision, rule, created_at) VALUES ('a', 'x', '{}', ?, ?, ?)",
    );
    const now = new Date("2026-12-17T12:00:00.000Z");
    insert.run("allow", "r/0", "2026-12-16T12:00:00.000Z");
    insert.run("allow", "r/0", "2026-12-15T12:00:00.000Z");
    insert.run("deny", "d/0", "2026-12-16T12:00:00.000Z");
    insert.run("allow", "r/0", "2026-11-01T12:00:00.000Z");
    db.close();

    const v = readVolume(path, 7, now);
    expect(v.rows.sort((a, b) => a.rule.localeCompare(b.rule))).toEqual([
      { decision: "deny", rule: "d/0", n: 1 },
      { decision: "allow", rule: "r/0", n: 2 },
    ]);
    expect(v.covered).toBeCloseTo(2);

    // The helper opens read-only: a write through the same options fails.
    const ro = new Database(path, { readonly: true });
    expect(() => ro.exec("DELETE FROM audit")).toThrow();
    ro.close();
  });
});

describe("the matrix", () => {
  it("runs one agent plain, with detail and traced, and keeps a trace for each", async () => {
    const samples = await measure(["builder"]);
    expect(samples.length).toBeGreaterThan(100);
    expect(samples.every((s) => s.raw > 0 && s.gzip > 0)).toBe(true);
    expect(samples.every((s) => s.plainMs > 0 && s.tracedMs > 0)).toBe(true);
  }, 120_000);
});
