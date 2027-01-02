// GET /api/evals/runs and /runs/:id (ADR 0162 §6): a stored run as a list and as
// the grid of cases by trials.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import type {
  EvalRun,
  EvalRunsView,
  EvalRunView,
} from "../../../src/contract/evals.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { createApp } from "../../support/app.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = AGENTS;

let root: string;
let store: SqliteDatabase;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-runs-route-"));
  store = new SqliteDatabase(join(root, "agents.db"));
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string) => app.request(`${BASE}${path}`, { headers: auth });

const run = (id: string, target: string, startedAt: string): EvalRun => ({
  id,
  target,
  suite: "regression",
  kind: "regression",
  gitSha: "abc1234",
  dirty: false,
  trials: 1,
  status: "completed",
  costUsd: 0.2,
  createdBy: "human",
  startedAt,
  endedAt: startedAt,
  pid: null,
  host: null,
});

const NOW = "2026-12-19T10:00:00.000Z";

function seed() {
  store.evalRuns.create(run("e_1", "builder", "2026-12-19T09:00:00.000Z"));
  store.evalRuns.create(run("e_2", "reviewer", "2026-12-19T10:00:00.000Z"));
  const add = (
    id: string,
    dimension: string,
    verdict: "pass" | "fail",
    o = {},
  ) =>
    store.evalRuns.addResult({
      id,
      runId: "e_1",
      caseId: "add-slugify",
      trial: 1,
      taskId: "t_1",
      dimension,
      verdict,
      value: null,
      grader: "code:state",
      reason: "task completed",
      createdAt: NOW,
      judgeModel: null,
      resultHash: null,
      ...o,
    });
  add("er_1", "success", "pass");
  add("er_2", "policy", "pass", { value: 2, grader: "code:policy" });
  add("er_3", "trial", "pass", { value: 0.2, grader: "runner", reason: null });
}

describe("GET /api/evals/runs", () => {
  it("lists runs newest first, and only a target's when named", async () => {
    seed();
    const all = (await (await get("/api/evals/runs")).json()) as EvalRunsView;
    expect(all.runs.map((r) => r.id)).toEqual(["e_2", "e_1"]);
    const one = (await (
      await get("/api/evals/runs?target=builder")
    ).json()) as EvalRunsView;
    expect(one.runs.map((r) => r.id)).toEqual(["e_1"]);
  });

  it("is empty with no runs", async () => {
    const res = await get("/api/evals/runs");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ runs: [] });
  });
});

describe("GET /api/evals/runs/:id", () => {
  it("gives the grid with the policy rate and denials per task", async () => {
    seed();
    const res = await get("/api/evals/runs/e_1");
    expect(res.status).toBe(200);
    const view = (await res.json()) as EvalRunView;
    expect(view.run.id).toBe("e_1");
    expect(view.passAt1).toBe(1);
    expect(view.cases[0]?.trials[0]).toMatchObject({
      verdict: "pass",
      taskId: "t_1",
      denials: 2,
    });
    expect(view.policy).toMatchObject({ n: 1, pass: 1, totalDenials: 2 });
  });

  it("answers 404 for an unknown run", async () => {
    expect((await get("/api/evals/runs/e_nope")).status).toBe(404);
  });

  it("needs the token", async () => {
    expect((await app.request(`${BASE}/api/evals/runs`)).status).toBe(401);
  });
});
