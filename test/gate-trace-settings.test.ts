// Which decisions get a trace (ADR 0149): a setting in the store, read on every
// decision; default `non_allow`.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { auditDetail } from "../src/core/domain/gate.ts";
import {
  DEFAULT_TRACE_SETTINGS,
  modeFor,
  parseTraceSettings,
  shouldTrace,
} from "../src/core/domain/gate-traces.ts";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

describe("parseTraceSettings", () => {
  it("accepts a default and per-agent modes", () => {
    expect(
      parseTraceSettings({ default: "all", agents: { builder: "off" } }),
    ).toEqual({ default: "all", agents: { builder: "off" } });
  });

  it("fills a missing default and agents", () => {
    expect(parseTraceSettings({})).toEqual(DEFAULT_TRACE_SETTINGS);
  });

  it.each([
    ["an unknown mode", { default: "some" }],
    ["an unknown agent mode", { default: "off", agents: { a: "most" } }],
    ["agents that are not an object", { default: "off", agents: [] }],
    ["not an object", "all"],
    ["null", null],
  ])("rejects %s", (_, value) => {
    expect(() => parseTraceSettings(value)).toThrow();
  });
});

describe("modeFor and shouldTrace", () => {
  const settings = { default: "non_allow", agents: { lead: "all" } } as const;

  it("gives an agent its own mode, else the default", () => {
    expect(modeFor(settings, "lead")).toBe("all");
    expect(modeFor(settings, "builder")).toBe("non_allow");
  });

  it("traces by mode and decision", () => {
    expect(shouldTrace("off", "deny")).toBe(false);
    expect(shouldTrace("non_allow", "allow")).toBe(false);
    expect(shouldTrace("non_allow", "ask")).toBe(true);
    expect(shouldTrace("non_allow", "deny")).toBe(true);
    expect(shouldTrace("all", "allow")).toBe(true);
  });
});

describe("the setting in the store", () => {
  let dir: string;
  let store: SqliteStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "trace-settings-"));
    store = new SqliteStore(join(dir, "agents.db"));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is non_allow with no agents when no row exists", () => {
    expect(store.traceSettings.get()).toEqual({
      default: "non_allow",
      agents: {},
    });
  });

  it("is read back as put, and replaced by the next put", () => {
    store.traceSettings.put({ default: "all", agents: { builder: "off" } });
    expect(store.traceSettings.get()).toEqual({
      default: "all",
      agents: { builder: "off" },
    });
    store.traceSettings.put({ default: "off", agents: {} });
    expect(store.traceSettings.get().default).toBe("off");
  });

  it("refuses to store an invalid setting and keeps the old one", () => {
    store.traceSettings.put({ default: "all", agents: {} });
    expect(() =>
      store.traceSettings.put({ default: "most" } as never),
    ).toThrow();
    expect(store.traceSettings.get().default).toBe("all");
  });

  it("reads the default when the stored value is damaged", () => {
    // A row written badly must not stop a decision.
    const raw = new Database(join(dir, "agents.db"));
    raw
      .prepare(
        "INSERT INTO settings (key, value_json, updated_at) VALUES ('gate-traces', ?, 'x')",
      )
      .run("{not json");
    raw.close();
    expect(store.traceSettings.get()).toEqual(DEFAULT_TRACE_SETTINGS);
  });
});

describe("recording by the stored setting", () => {
  const fx = ruleFixture();
  let dir: string;
  let store: SqliteStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "trace-settings-"));
    store = new SqliteStore(join(dir, "agents.db"));
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const record = async (action: Action) => {
    const mode = modeFor(store.traceSettings.get(), "builder");
    const result = await fx.gateResult("builder", action, { mode });
    store.audit({
      agent: "builder",
      action: "tool:Bash",
      args: {},
      decision: result.decision,
      rule: result.rule,
      ...auditDetail(result),
    });
    return result;
  };
  const traced = () => store.gateTraces.stats().traces;

  it("stores a trace for a deny and none for an allow under non_allow", async () => {
    await record(bash("git status"));
    expect(traced()).toBe(0);
    await record(bash("rm -rf /"));
    expect(traced()).toBe(1);
  });

  it("stores none under off, and one for an allow under all", async () => {
    store.traceSettings.put({ default: "off", agents: {} });
    await record(bash("rm -rf /"));
    expect(traced()).toBe(0);
    store.traceSettings.put({ default: "all", agents: {} });
    await record(bash("git status"));
    expect(traced()).toBe(1);
  });
});
