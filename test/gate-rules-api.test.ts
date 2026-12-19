// The rules browser: /api/gate/rules, one entity, and who a rule affects (ADR 0153).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type {
  Affected,
  Entity,
  EntitySummary,
  RulesVersion,
} from "../src/contract/gate.ts";
import { prologDeps } from "../src/main/deps.ts";
import { systemClock } from "./clock.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { AGENTS } from "./rules-golden-cases.ts";

const AUTH = { authorization: "Bearer t" };
let root: string;
let store: SqliteStore;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-rules-api-"));
  store = new SqliteStore(join(root, "agents.db"));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: AGENTS,
    token: "t",
    port: 7777,
    ...prologDeps({ engine, rulesDir: RULES_DIR, agentsDir: AGENTS }),
  });
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = AUTH) =>
  app.request(`http://127.0.0.1:7777${path}`, { headers });

describe("GET /api/gate/rules", () => {
  it("lists the version and every entity with its clause count", async () => {
    const res = await get("/api/gate/rules");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      version: RulesVersion;
      entities: EntitySummary[];
    };
    expect(body.version.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.version.files["rules/core/gate.pl"]).toMatch(/^[0-9a-f]{64}$/);
    const ids = body.entities.map((e) => e.id);
    for (const id of [
      "core",
      "lib",
      "feature:tools",
      "team:dev",
      "agent:builder",
    ]) {
      expect(ids, id).toContain(id);
    }
    const core = body.entities.find((e) => e.id === "core");
    expect(core).toMatchObject({ kind: "core", label: "core" });
    expect(core?.clauseCount).toBeGreaterThan(20);
    expect(
      body.entities.find((e) => e.id === "agent:builder")?.clauseCount,
    ).toBeGreaterThan(3);
  });

  it("needs the token", async () => {
    expect((await get("/api/gate/rules", {})).status).toBe(401);
  });
});

describe("GET /api/gate/rules/:entity", () => {
  it("gives builder's clauses, restrictions with their origin, and facts", async () => {
    const res = await get("/api/gate/rules/agent:builder");
    expect(res.status).toBe(200);
    const e = (await res.json()) as Entity;
    expect(e.kind).toBe("agent");
    expect(e.files.map((f) => f.path)).toContain(
      "agents/builder/rules/push.pl",
    );
    const push = e.restricts?.find((r) => r.name === "push_claude_only");
    expect(push).toMatchObject({
      decision: "deny",
      via: "agent:builder",
      form: "restrict",
      strength: "default",
    });
    expect(push?.ref).toMatchObject({
      file: "agents/builder/rules/push.pl",
      pred: "restrict/3",
      origin: "agent:builder",
    });
    expect(push?.ref.line).toBeGreaterThan(0);
    expect(e.restricts?.map((r) => r.name)).toContain("uses(no_delegation)");
    expect(
      e.facts?.find((g) => g.pred === "bash_prefix/2")?.facts.length,
    ).toBeGreaterThan(10);
  });

  it("gives a team's firm uses and its members", async () => {
    const e = (await (await get("/api/gate/rules/team:dev")).json()) as Entity;
    expect(e.restricts).toEqual([
      expect.objectContaining({
        name: "uses(no_verify_skip)",
        decision: null,
        form: "uses",
        strength: "firm",
        via: "team:dev",
      }),
    ]);
    expect(e.members).toContain("builder");
  });

  it("gives core clauses with the rule they define", async () => {
    const e = (await (await get("/api/gate/rules/core")).json()) as Entity;
    const clause = e.clauses.find((c) => c.rule === "default_deny/0");
    expect(clause?.ref).toMatchObject({
      file: "rules/core/gate.pl",
      pred: "decide_rule/4",
      origin: "core",
    });
    expect(clause?.text).toMatch(/\.$/);
    expect(e.clauses.some((c) => c.hasCut)).toBe(true);
  });

  it("is 404 for an unknown entity", async () => {
    expect((await get("/api/gate/rules/agent:nobody")).status).toBe(404);
    expect((await get("/api/gate/rules/nothing")).status).toBe(404);
  });
});

describe("GET /api/gate/rules/affected", () => {
  it("lists the agents a rule reaches, through their team or own folder", async () => {
    store.audit({
      agent: "builder",
      action: "tool:Bash",
      args: {},
      decision: "deny",
      rule: "team:dev:no_verify_skip",
      layer: "team",
    });
    const res = await get("/api/gate/rules/affected?rule=no_verify_skip");
    expect(res.status).toBe(200);
    const a = (await res.json()) as Affected;
    expect(a.rule).toBe("no_verify_skip");
    expect(a.clause?.origin).toBe("team:dev");
    const builder = a.agents.find((x) => x.id === "builder");
    expect(builder).toMatchObject({
      through: "team:dev",
      changed7d: { deny: 1 },
    });
    expect(a.agents.find((x) => x.id === "lead")?.changed7d).toEqual({});
  });

  it("finds an agent's own rule, and a predicate's clause", async () => {
    const own = (await (
      await get("/api/gate/rules/affected?rule=push_claude_only")
    ).json()) as Affected;
    expect(own.agents.map((x) => [x.id, x.through]).sort()).toEqual([
      ["builder", "agent:builder"],
      ["ops", "agent:ops"],
    ]);
    const pred = await get("/api/gate/rules/affected?pred=bash_allowed/2");
    expect(pred.status).toBe(200);
    const p = (await pred.json()) as Affected;
    expect(p.clause).toMatchObject({
      pred: "feature_rule/5",
      file: "rules/features/tools.pl",
      origin: "feature:tools",
    });
    expect(p.text).toContain("'bash_allowed/2'");
    expect(p.agents.length).toBeGreaterThan(5);
  });

  it("matches a library rule by its name as text, never as a pattern", async () => {
    const lib = (await (
      await get("/api/gate/rules/affected?rule=no_delegation")
    ).json()) as Affected;
    expect(lib.agents.map((x) => x.id)).toContain("builder");
    expect(lib.agents.map((x) => x.id)).not.toContain("architect");
    // Pattern characters are plain text: no 500, no match on every uses(...).
    for (const rule of ["(", ".*", "no_deleg.*", "edit_only|no_delegation"]) {
      const res = await get(
        `/api/gate/rules/affected?rule=${encodeURIComponent(rule)}`,
      );
      expect(res.status, rule).toBe(404);
    }
  });

  it("loads the rules once per request, not once per team and agent", async () => {
    // Reloading every agent's rules for each entity made this take seconds.
    const load = vi.spyOn(PrologRules.prototype, "load");
    try {
      const res = await get("/api/gate/rules/affected?rule=no_delegation");
      expect(res.status).toBe(200);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
    }
  });

  it("is 400 without exactly one of rule and pred, 404 for none found", async () => {
    expect((await get("/api/gate/rules/affected")).status).toBe(400);
    expect((await get("/api/gate/rules/affected?rule=a&pred=b/1")).status).toBe(
      400,
    );
    expect(
      (await get("/api/gate/rules/affected?rule=no_such_rule")).status,
    ).toBe(404);
  });
});
