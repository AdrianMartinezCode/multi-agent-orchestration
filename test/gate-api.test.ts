// /api/gate/decisions, a decision, its trace, and the trace settings (ADR 0149).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { Decision, Trace } from "../src/contract/gate.ts";
import { auditDetail } from "../src/core/domain/gate.ts";
import { prologDeps } from "../src/main/deps.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { systemClock } from "./clock.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { AGENTS, specs } from "./rules-golden-cases.ts";

const AUTH = { authorization: "Bearer t" };
const spec = (id: string) => specs.find((s) => s.id === id) as never;

let root: string;
let store: SqliteStore;
let app: Hono;
let deps: ReturnType<typeof prologDeps>;

const make = (noAuth = false) =>
  createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: AGENTS,
    token: "t",
    port: 7777,
    ...(noAuth && { noAuth }),
    ...deps,
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-api-"));
  store = new SqliteStore(join(root, "agents.db"));
  deps = prologDeps({
    engine,
    rulesDir: RULES_DIR,
    agentsDir: AGENTS,
    traceMode: (agent) => (agent === "lead" ? "off" : "all"),
  });
  app = make();
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const bash = (agent: string, command: string, tainted = false): GateInput => ({
  agent,
  spec: spec(agent),
  action: { kind: "tool", tool: "Bash", input: { command } },
  workdir: "/home/u/repo",
  thread: { id: "t1", hops: 0, turns: 0, ...(tainted && { tainted }) },
});

/** Decides and audits like the loop does; returns the audit seq. */
async function decide(input: GateInput): Promise<number> {
  const result = await deps.gate(input);
  store.audit({
    agent: input.agent,
    action: "tool:Bash",
    args: {},
    decision: result.decision,
    rule: result.rule,
    ...auditDetail(result),
  });
  return store.gateDecisions({ limit: 1 }).rows[0]?.id as number;
}

const get = (path: string, headers: Record<string, string> = AUTH) =>
  app.request(`http://127.0.0.1:7777${path}`, { headers });
const send = (
  path: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = AUTH,
  a: Hono = app,
) =>
  a.request(`http://127.0.0.1:7777${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("GET /api/gate/decisions", () => {
  it("lists newest first, filters, and pages with next", async () => {
    const a = await decide(bash("builder", "git status"));
    const b = await decide(bash("builder", "git status", true));
    const c = await decide(bash("lead", "rm -rf /"));

    const all = (await (await get("/api/gate/decisions")).json()) as {
      decisions: Decision[];
      next?: number;
    };
    expect(all.decisions.map((d) => d.id)).toEqual([c, b, a]);
    expect(all.next).toBeUndefined();

    const mine = (await (
      await get("/api/gate/decisions?agent=builder&decision=ask,deny")
    ).json()) as { decisions: Decision[] };
    expect(mine.decisions.map((d) => d.id)).toEqual([b]);
    expect(mine.decisions[0]?.rule).toBe("tainted_thread/1");

    const layer = (await (
      await get("/api/gate/decisions?layer=taint")
    ).json()) as { decisions: Decision[] };
    expect(layer.decisions.map((d) => d.id)).toEqual([b]);

    const byRule = (await (
      await get("/api/gate/decisions?rule=tainted_thread")
    ).json()) as { decisions: Decision[] };
    expect(byRule.decisions.map((d) => d.id)).toEqual([b]);

    const page = (await (await get("/api/gate/decisions?limit=1")).json()) as {
      decisions: Decision[];
      next?: number;
    };
    expect(page.decisions.map((d) => d.id)).toEqual([c]);
    expect(page.next).toBe(c);
    const rest = (await (
      await get(`/api/gate/decisions?before=${page.next}&limit=5`)
    ).json()) as { decisions: Decision[] };
    expect(rest.decisions.map((d) => d.id)).toEqual([b, a]);
  });

  it("answers 400 to a bad filter", async () => {
    for (const q of [
      "decision=maybe",
      "limit=0",
      "limit=x",
      "before=-1",
      "layer=restrict",
    ]) {
      expect((await get(`/api/gate/decisions?${q}`)).status, q).toBe(400);
    }
  });

  it("needs the token", async () => {
    expect((await get("/api/gate/decisions", {})).status).toBe(401);
  });
});

describe("GET /api/gate/decisions/:id", () => {
  it("gives the decision with its detail", async () => {
    const id = await decide(bash("builder", "git status", true));
    const res = await get(`/api/gate/decisions/${id}`);
    expect(res.status).toBe(200);
    const d = (await res.json()) as Decision;
    expect(d).toMatchObject({
      id,
      agent: "builder",
      decision: "ask",
      rule: "tainted_thread/1",
      layer: "taint",
      base: { decision: "allow", rule: "bash_allowed/2" },
      traced: true,
    });
    expect(d.action).toMatch(/^tool\('Bash',bash\('git status'/);
    expect(d.facts).toContain("tainted");
    expect(d.rulesVersion).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is 404 for no such decision", async () => {
    expect((await get("/api/gate/decisions/9999")).status).toBe(404);
    expect((await get("/api/gate/decisions/abc")).status).toBe(404);
  });
});

describe("GET /api/gate/decisions/:id/trace", () => {
  it("gives the decompressed trace with five steps", async () => {
    const id = await decide(bash("builder", "git status", true));
    const res = await get(`/api/gate/decisions/${id}/trace`);
    expect(res.status).toBe(200);
    const trace = (await res.json()) as Trace;
    expect(trace.decisionId).toBe(id);
    expect(trace.steps.map((s) => s.step)).toEqual([
      "decide_rule",
      "team",
      "agent",
      "taint",
      "grant",
    ]);
    expect(trace.root.goal).toMatch(/^decide\(builder,/);
  });

  it("is 404 not_recorded with the mode when none was kept", async () => {
    const id = await decide(bash("lead", "git status"));
    const res = await get(`/api/gate/decisions/${id}/trace`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "not_recorded",
      recordingMode: "non_allow",
    });
    expect((await get("/api/gate/decisions/9999/trace")).status).toBe(404);
  });
});

describe("/api/settings/gate-traces", () => {
  it("GET gives the default and the storage stats", async () => {
    const body = await (await get("/api/settings/gate-traces")).json();
    expect(body).toEqual({
      default: "non_allow",
      agents: {},
      stats: {
        tracesBytes: 0,
        traces: 0,
        maxBytes: 200 * 1024 * 1024,
        maxDays: 30,
      },
    });
  });

  it("PUT stores a valid setting and returns it", async () => {
    const put = { default: "all", agents: { builder: "off" } };
    const res = await send("/api/settings/gate-traces", "PUT", put);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(put);
    expect(store.traceSettings.get()).toEqual(put);
  });

  it("PUT refuses an unknown mode, agent, extra key or shape", async () => {
    const bad = [
      { default: "sometimes", agents: {} },
      { default: "all", agents: { builder: "loud" } },
      { default: "all", agents: { nobody: "off" } },
      { default: "all", agents: {}, extra: 1 },
      { default: "all" },
      [],
    ];
    for (const body of bad) {
      const res = await send("/api/settings/gate-traces", "PUT", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(store.traceSettings.get().default).toBe("non_allow");
  });

  it("PUT needs the token, or the page's Origin under noAuth", async () => {
    const put = { default: "off", agents: {} };
    expect(
      (await send("/api/settings/gate-traces", "PUT", put, {})).status,
    ).toBe(401);
    const open = make(true);
    expect(
      (await send("/api/settings/gate-traces", "PUT", put, {}, open)).status,
    ).toBe(401);
    const origin = { origin: "http://127.0.0.1:7777" };
    expect(
      (await send("/api/settings/gate-traces", "PUT", put, origin, open))
        .status,
    ).toBe(200);
  });
});
