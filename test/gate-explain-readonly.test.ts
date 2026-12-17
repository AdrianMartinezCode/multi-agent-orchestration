// Explain, re-evaluate and matrix change nothing (ADR 0153): no audit row, no
// trace, no fact left in the engine, and a live decision right after is as it
// was. Their 400s and 404s.
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { Explanation, Matrix } from "../src/contract/gate.ts";
import { auditDetail } from "../src/core/domain/gate.ts";
import { prologDeps } from "../src/main/deps.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { systemClock } from "./clock.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { AGENTS, specs } from "./rules-golden-cases.ts";

const AUTH = { authorization: "Bearer t" };
const STATUS = "tool('Bash',bash('git status','git status'))";
const PUSH = "tool('Bash',bash('git push','git push'))";

// A copy of the rules, so a test can edit a file.
const rulesDir = mkdtempSync(join(tmpdir(), "gate-explain-rules-"));
cpSync(RULES_DIR, rulesDir, { recursive: true });
afterAll(() => rmSync(rulesDir, { recursive: true, force: true }));

let root: string;
let store: SqliteStore;
let app: Hono;
let deps: ReturnType<typeof prologDeps>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gate-explain-"));
  store = new SqliteStore(join(root, "agents.db"));
  deps = prologDeps({
    engine,
    rulesDir,
    agentsDir: AGENTS,
    traceMode: () => "all",
  });
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: AGENTS,
    token: "t",
    port: 7777,
    ...deps,
  });
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const bash = (command: string, tainted = false): GateInput => ({
  agent: "builder",
  spec: specs.find((s) => s.id === "builder") as never,
  action: { kind: "tool", tool: "Bash", input: { command } },
  workdir: "/home/u/repo",
  thread: { id: "t1", hops: 0, turns: 0, ...(tainted && { tainted }) },
});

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

const post = (path: string, body: unknown) =>
  app.request(`http://127.0.0.1:7777${path}`, {
    method: "POST",
    headers: { ...AUTH, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const explain = (body: Record<string, unknown>) =>
  post("/api/gate/explain", { agent: "builder", action: STATUS, ...body });

const counts = () => ({
  audit: store.gateDecisions({ limit: 200 }).rows.length,
  traces: store.gateTraces.stats().traces,
});

describe("POST /api/gate/explain", () => {
  it("explains an action, and the tainted shortcut changes the answer", async () => {
    const plain = (await (await explain({})).json()) as Explanation;
    expect(plain).toMatchObject({ decision: "allow", rule: "bash_allowed/2" });
    expect(plain.trace.steps).toHaveLength(5);
    expect(plain.trace.invalid).toBeUndefined();

    const tainted = (await (
      await explain({ tainted: true })
    ).json()) as Explanation;
    expect(tainted).toMatchObject({
      decision: "ask",
      rule: "tainted_thread/1",
    });
    expect(tainted.trace.facts.decision).toEqual(["tainted"]);

    const byFact = (await (
      await explain({ facts: ["tainted"] })
    ).json()) as Explanation;
    expect(byFact.rule).toBe("tainted_thread/1");
  });

  it("takes agent facts away and adds them", async () => {
    const prefixes = (e: Explanation) =>
      e.trace.facts.agent.find((g) => g.pred === "bash_prefix/2")?.facts ?? [];
    const gone = (await (
      await explain({
        agentFacts: { remove: ["bash_prefix(builder,'git status')"] },
      })
    ).json()) as Explanation;
    expect(prefixes(gone)).not.toContain("bash_prefix(builder,'git status')");
    expect(prefixes(gone)).toContain("bash_prefix(builder,'git diff')");

    const zzz = "tool('Bash',bash('zzz run','zzz run'))";
    const without = (await (
      await explain({ action: zzz })
    ).json()) as Explanation;
    expect(without.decision).not.toBe("allow");
    const added = (await (
      await explain({
        action: zzz,
        agentFacts: { add: ["bash_prefix(builder,zzz)"] },
      })
    ).json()) as Explanation;
    expect(added).toMatchObject({ decision: "allow", rule: "bash_allowed/2" });
  });

  it("changes nothing: no audit row, no trace, no fact, same live answer", async () => {
    await decide(bash("git status"));
    const before = counts();
    const live = await deps.gate(bash("git status"));

    await explain({ tainted: true, granted: true });
    await post("/api/gate/matrix", {
      agents: ["builder", "lead"],
      actions: [{ label: "status", term: STATUS }],
      tainted: true,
      granted: false,
    });
    const id = await decide(bash("git status", true));
    const mid = counts();
    await post(`/api/gate/decisions/${id}/reevaluate`, {});

    expect(counts()).toEqual(mid);
    expect(mid).toEqual({ audit: before.audit + 1, traces: before.traces + 1 });
    // No fact stays asserted; a live decision sees none of the explain's.
    expect(engine.once("tainted")).toBeNull();
    expect(engine.once("granted")).toBeNull();
    expect(engine.once("agent(_)")).toBeNull();
    const after = await deps.gate(bash("git status"));
    expect({ ...after, detail: undefined }).toEqual({
      ...live,
      detail: undefined,
    });
    expect(after.decision).toBe("allow");
  });

  it("answers 400 with the column of a syntax error", async () => {
    const res = await explain({ action: "tool('Bash',bash('ls'" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; column: number };
    expect(body.error).toBe("syntax");
    expect(body.column).toBeGreaterThan(1);
  });

  it("answers 400 to a term that is not an action, and to bad facts", async () => {
    for (const action of ["halt", "shell(rm)", "tool(X,none)"]) {
      const res = await explain({ action });
      expect(res.status, action).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("action");
    }
    for (const facts of [["halt"], ["agent(x)"], ["tainted("]]) {
      expect((await explain({ facts })).status, facts.join()).toBe(400);
    }
    expect((await explain({ agentFacts: { add: ["halt"] } })).status).toBe(400);
    expect((await post("/api/gate/explain", { agent: 3 })).status).toBe(400);
    expect((await post("/api/gate/explain", [])).status).toBe(400);
  });

  it("answers 404 to an unknown agent, and needs the token", async () => {
    expect((await explain({ agent: "nobody" })).status).toBe(404);
    const res = await app.request("http://127.0.0.1:7777/api/gate/explain", {
      method: "POST",
      body: "{}",
    });
    expect(res.status).toBe(401);
  });
});

describe("POST /api/gate/decisions/:id/reevaluate", () => {
  it("runs the stored action and facts against the current rules", async () => {
    const id = await decide(bash("git status", true));
    const res = await post(`/api/gate/decisions/${id}/reevaluate`, {});
    expect(res.status).toBe(200);
    const out = (await res.json()) as Explanation;
    expect(out).toMatchObject({ decision: "ask", rule: "tainted_thread/1" });
    expect(out.trace.decisionId).toBe(id);
    expect(out.reEvaluation).toMatchObject({
      sameResult: true,
      changedFiles: [],
    });
    expect(out.reEvaluation?.storedFacts).toContain("tainted");
    expect(out.reEvaluation?.rulesVersion).toBe(
      out.reEvaluation?.originalRulesVersion,
    );
  });

  it("names the files that changed and whether the result did", async () => {
    const id = await decide(bash("git status"));
    // A rule that now denies git status for builder: a new first clause.
    appendFileSync(join(rulesDir, "lib", "git.pl"), "\n% edited\n");
    const out = (await (
      await post(`/api/gate/decisions/${id}/reevaluate`, {})
    ).json()) as Explanation;
    expect(out.reEvaluation?.changedFiles).toEqual(["rules/lib/git.pl"]);
    expect(out.reEvaluation?.rulesVersion).not.toBe(
      out.reEvaluation?.originalRulesVersion,
    );
    expect(out.reEvaluation?.sameResult).toBe(true);
  });

  it("is 404 for no decision and 409 for one that stored no action", async () => {
    expect((await post("/api/gate/decisions/9999/reevaluate", {})).status).toBe(
      404,
    );
    store.audit({
      agent: "builder",
      action: "tool:Bash",
      args: {},
      decision: "deny",
      rule: "default_deny/0",
    });
    const id = store.gateDecisions({ limit: 1 }).rows[0]?.id;
    expect(
      (await post(`/api/gate/decisions/${id}/reevaluate`, {})).status,
    ).toBe(409);
  });
});

describe("POST /api/gate/matrix", () => {
  const actions = [
    { label: "status", term: STATUS },
    { label: "push", term: PUSH },
  ];

  it("answers every agent and action, and tainted changes a cell", async () => {
    const body = { agents: ["builder", "lead"], actions, granted: false };
    const plain = (await (
      await post("/api/gate/matrix", { ...body, tainted: false })
    ).json()) as Matrix;
    expect(plain.columns.map((c) => c.label)).toEqual(["status", "push"]);
    expect(plain.rows.map((r) => r.agent)).toEqual(["builder", "lead"]);
    expect(plain.rows[0]?.cells[0]).toEqual({
      decision: "allow",
      rule: "bash_allowed/2",
    });
    const tainted = (await (
      await post("/api/gate/matrix", { ...body, tainted: true })
    ).json()) as Matrix;
    expect(tainted.rows[0]?.cells[0]).toEqual({
      decision: "ask",
      rule: "tainted_thread/1",
    });
  });

  it("answers 400 above 50 agents or 40 actions, and to bad terms", async () => {
    const agents = Array.from({ length: 51 }, (_, i) => `a${i}`);
    const res = await post("/api/gate/matrix", {
      agents,
      actions,
      tainted: false,
      granted: false,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("too_large");
    const many = Array.from({ length: 41 }, (_, i) => ({
      label: `l${i}`,
      term: STATUS,
    }));
    expect((await post("/api/gate/matrix", { actions: many })).status).toBe(
      400,
    );
    const bad = await post("/api/gate/matrix", {
      actions: [{ label: "x", term: "tool(" }],
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("syntax");
    expect(
      (
        await post("/api/gate/matrix", {
          actions: [{ label: "x", term: "halt" }],
        })
      ).status,
    ).toBe(400);
    expect((await post("/api/gate/matrix", { actions: 3 })).status).toBe(400);
    expect(
      (await post("/api/gate/matrix", { agents: ["nobody"], actions })).status,
    ).toBe(404);
  });
});
