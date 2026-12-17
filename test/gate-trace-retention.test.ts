// Traces are capped by size and by age, oldest first; the audit rows stay and
// lose only their trace_id (ADR 0149).
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { AuditEntry } from "../src/ports/store/audit.ts";

let dir: string;
let path: string;
let store: SqliteStore | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gate-retention-"));
  path = join(dir, "agents.db");
});
afterEach(() => {
  store?.close();
  rmSync(dir, { recursive: true, force: true });
});

// Random hex does not compress to nothing, so its gzip size is a real number.
const noisy = (n: number): string =>
  JSON.stringify({ n, noise: randomBytes(1500).toString("hex") });
const gz = (json: string): number => gzipSync(json).length;

const withTrace = (n: number, trace: string): AuditEntry => ({
  agent: "builder",
  action: "tool:Bash",
  args: { n },
  decision: "deny",
  rule: "r/0",
  base: { decision: "allow", rule: "r/0" },
  layer: "decide_rule",
  facts: [],
  rulesVersion: "v",
  trace,
});

const audit = () => {
  const raw = new Database(path, { readonly: true });
  const out = raw
    .prepare("SELECT seq, trace_id FROM audit ORDER BY seq")
    .all() as { seq: number; trace_id: number | null }[];
  raw.close();
  return out;
};

describe("trace retention", () => {
  it("deletes the oldest traces past the byte cap, counted on the compressed size", () => {
    const traces = [0, 1, 2, 3].map(noisy);
    const sizes = traces.map(gz);
    // Room for two and a half traces: the two newest stay.
    const cap = Math.floor(((sizes[2] ?? 0) + (sizes[3] ?? 0)) * 1.25);
    store = new SqliteStore(path, { traceMaxBytes: cap });
    for (const [n, t] of traces.entries()) store.audit(withTrace(n, t));
    const rows = audit();
    expect(rows.map((r) => r.trace_id === null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(store.gateTraces.stats()).toEqual({
      traces: 2,
      bytes: (sizes[2] ?? 0) + (sizes[3] ?? 0),
    });
    expect(rows).toHaveLength(4);
  });

  it("keeps traces whose raw size is over the cap when they compress under it", () => {
    // 4 x 100 KB raw against a 1 KB cap: each gzips to about 100 bytes.
    const big = "x".repeat(100_000);
    store = new SqliteStore(path, { traceMaxBytes: 1000 });
    for (let n = 0; n < 4; n++) store.audit(withTrace(n, big));
    expect(store.gateTraces.stats().traces).toBe(4);
    expect(store.gateTraces.stats().bytes).toBe(4 * gz(big));
    expect(audit().every((r) => r.trace_id !== null)).toBe(true);
  });

  it("deletes traces older than the day cap on the next insert", () => {
    store = new SqliteStore(path, { traceMaxDays: 30 });
    store.audit(withTrace(0, "{}"));
    const raw = new Database(path);
    raw.exec("UPDATE gate_traces SET created_at = '2020-01-01T00:00:00.000Z'");
    raw.close();
    store.audit(withTrace(1, "{}"));
    const rows = audit();
    expect(rows.map((r) => r.trace_id === null)).toEqual([true, false]);
    expect(store.gateTraces.stats().traces).toBe(1);
  });

  it("keeps everything under both caps", () => {
    store = new SqliteStore(path);
    for (let n = 0; n < 3; n++) store.audit(withTrace(n, noisy(n)));
    expect(store.gateTraces.stats().traces).toBe(3);
    expect(audit().every((r) => r.trace_id !== null)).toBe(true);
  });

  it("never touches the audit table's own rows", () => {
    store = new SqliteStore(path, { traceMaxBytes: 1, traceMaxDays: 1 });
    for (let n = 0; n < 3; n++) store.audit(withTrace(n, noisy(n)));
    expect(audit()).toHaveLength(3);
    expect(store.gateTraces.stats().traces).toBe(0);
  });
});
