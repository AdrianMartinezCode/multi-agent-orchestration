// A decision's detail lands in the audit row, and its trace in gate_traces in
// the same transaction (ADR 0153). A trace store that fails never loses the row.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { commitTurn } from "../src/core/app/commit.ts";
import { auditDetail } from "../src/core/domain/gate.ts";
import type { GateResult } from "../src/core/domain/types.ts";

let dir: string;
let path: string;
let store: SqliteStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gate-audit-"));
  path = join(dir, "agents.db");
  store = new SqliteStore(path);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const TRACE = JSON.stringify({ root: { goal: "decide/4" } });

const denied: GateResult = {
  decision: "deny",
  rule: "team:t:no_push[loosens:x/1]",
  detail: {
    base: { decision: "allow", rule: "bash_allowed/2" },
    layer: "team",
    facts: ["thread_id(t1)", "tainted"],
    rulesVersion: "abc123",
    trace: TRACE,
  },
};

const entry = (result: GateResult) => ({
  agent: "builder",
  action: "tool:Bash",
  args: { command: "git push" },
  decision: result.decision,
  rule: result.rule,
  ...auditDetail(result),
});

const rows = () => {
  const raw = new Database(path, { readonly: true });
  const out = raw.prepare("SELECT * FROM audit ORDER BY seq").all() as Record<
    string,
    unknown
  >[];
  raw.close();
  return out;
};

describe("auditing a decision with detail", () => {
  it("writes facts, base, layer, rules version and a trace_id", () => {
    store.audit(entry(denied));
    const [row] = rows();
    expect(row).toMatchObject({
      decision: "deny",
      base_decision: "allow",
      base_rule: "bash_allowed/2",
      layer: "team",
      rules_version: "abc123",
    });
    expect(JSON.parse(row?.facts_json as string)).toEqual([
      "thread_id(t1)",
      "tainted",
    ]);
    expect(row?.trace_id).toEqual(expect.any(Number));
    expect(store.gateTraces.read(row?.trace_id as number)).toBe(TRACE);
  });

  it("keeps the columns when there is no trace, with a null trace_id", () => {
    const { trace: _, ...detail } = denied.detail as NonNullable<
      GateResult["detail"]
    >;
    store.audit(entry({ ...denied, detail }));
    const [row] = rows();
    expect(row?.layer).toBe("team");
    expect(row?.trace_id).toBeNull();
    expect(store.gateTraces.stats().traces).toBe(0);
  });

  it("writes an entry with no detail as before, all new columns null", () => {
    store.audit(entry({ decision: "allow", rule: "x/0" }));
    const [row] = rows();
    for (const c of ["facts_json", "base_decision", "layer", "trace_id"]) {
      expect(row?.[c]).toBeNull();
    }
  });

  it("writes the same through a buffered native turn's commit", () => {
    store.enqueue({
      thread: "t1",
      from: "human",
      to: "builder",
      kind: "tell",
      body: "hi",
      hops: 0,
    });
    const trigger = store.claimNext();
    if (!trigger) throw new Error("no message");
    commitTurn(store, {
      trigger,
      agent: "builder",
      output: "",
      toolCalls: [],
      outgoing: [],
      audit: [entry(denied)],
    });
    const [row] = rows();
    expect(row?.layer).toBe("team");
    expect(store.gateTraces.read(row?.trace_id as number)).toBe(TRACE);
  });

  it("keeps the audit row when the trace cannot be stored", () => {
    const raw = new Database(path);
    raw.exec("DROP TABLE gate_traces");
    raw.close();
    const written: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => {
      written.push(String(s));
      return true;
    }) as typeof process.stderr.write;
    try {
      store.audit(entry(denied));
    } finally {
      process.stderr.write = real;
    }
    const [row] = rows();
    expect(row).toMatchObject({ decision: "deny", layer: "team" });
    expect(row?.trace_id).toBeNull();
    expect(written.join("")).toContain("gate: trace_error");
  });
});
