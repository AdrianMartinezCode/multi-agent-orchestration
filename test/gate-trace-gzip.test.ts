// A trace is stored gzipped (ADR 0153); reads give the JSON back, and the size
// column is the compressed bytes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { AuditEntry } from "../src/ports/store/audit.ts";

let dir: string;
let path: string;
let store: SqliteStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gate-gzip-"));
  path = join(dir, "agents.db");
  store = new SqliteStore(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const entry = (trace: string): AuditEntry => ({
  agent: "builder",
  action: "tool:Bash",
  args: {},
  decision: "deny",
  rule: "r/0",
  base: { decision: "allow", rule: "r/0" },
  layer: "decide_rule",
  facts: [],
  rulesVersion: "v",
  trace,
});

const stored = () => {
  const raw = new Database(path, { readonly: true });
  const row = raw
    .prepare("SELECT id, size, trace_gz FROM gate_traces")
    .get() as {
    id: number;
    size: number;
    trace_gz: Buffer;
  };
  raw.close();
  return row;
};

describe("gzipped traces", () => {
  it("round-trips a large trace with non-ASCII text through read()", () => {
    const json = JSON.stringify({
      goal: "decide/4",
      children: Array.from({ length: 2000 }, (_, i) => ({
        goal: `bash_prefix(git, "añadir ✓ ${i}")`,
      })),
    });
    store.audit(entry(json));
    const row = stored();
    expect(store.gateTraces.read(row.id)).toBe(json);
  });

  it("stores gzip bytes, and size is the compressed length", () => {
    const json = JSON.stringify({ goal: "x".repeat(50_000) });
    store.audit(entry(json));
    const row = stored();
    expect(Buffer.isBuffer(row.trace_gz)).toBe(true);
    expect(row.trace_gz.subarray(0, 2).toString("hex")).toBe("1f8b");
    expect(gunzipSync(row.trace_gz).toString()).toBe(json);
    expect(row.size).toBe(row.trace_gz.length);
    expect(row.size).toBeLessThan(Buffer.byteLength(json) / 10);
    expect(store.gateTraces.stats().bytes).toBe(row.size);
  });

  it("reads null for an id that is not stored", () => {
    expect(store.gateTraces.read(999)).toBeNull();
  });
});
