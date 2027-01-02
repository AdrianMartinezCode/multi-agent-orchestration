// GET /api/evals/scorecards (ADR 0162 §2): the real agents and teams of this
// repo, an empty store, so the numbers are zero and the profiles are what counts.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import type { ScorecardsView } from "../../../src/contract/evals.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { fsProject } from "../../support/agents.ts";
import { createApp } from "../../support/app.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = AGENTS;

let root: string;
let store: SqliteDatabase;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-route-"));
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

describe("GET /api/evals/scorecards", () => {
  it("gives one agent's scorecard with the profile of its eval_profile", async () => {
    const res = await get("/api/evals/scorecards?target=builder");
    expect(res.status).toBe(200);
    const view = (await res.json()) as ScorecardsView;
    expect(view.bucket).toBe("week");
    expect(view.since).toBeNull();
    expect(view.errors).toEqual([]);
    expect(view.scorecards).toHaveLength(1);
    const card = view.scorecards[0];
    expect(card?.target).toBe("builder");
    expect(card?.profile).toBe("coder");
    expect(card?.dimensions).toContain("success");
    // This worktree is in git, and agents/builder/ has history.
    expect(card?.versions.length).toBeGreaterThan(0);
    expect(card?.versions[0]?.sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("gives a team's scorecard under team:<id> with the team profile by default", async () => {
    const res = await get("/api/evals/scorecards?target=team:dev");
    expect(res.status).toBe(200);
    const view = (await res.json()) as ScorecardsView;
    expect(view.scorecards.map((c) => [c.target, c.profile])).toEqual([
      ["team:dev", "team"],
    ]);
  });

  it("without a target gives every agent and every team, sorted", async () => {
    const defs = fsProject(agentsDir);
    const res = await get("/api/evals/scorecards");
    expect(res.status).toBe(200);
    const view = (await res.json()) as ScorecardsView;
    const agents = defs.agents
      .all()
      .map((s) => s.id)
      .sort();
    const teams = defs.teams
      .all()
      .teams.map((t) => `team:${t.id}`)
      .sort();
    expect(agents.length).toBeGreaterThan(0);
    expect(teams.length).toBeGreaterThan(0);
    expect(view.scorecards.map((c) => c.target)).toEqual([...agents, ...teams]);
    expect(view.errors).toEqual([]);
  });

  it("echoes since as an ISO time and accepts the Nd form", async () => {
    const iso = await get(
      "/api/evals/scorecards?target=builder&since=2026-12-01",
    );
    expect(((await iso.json()) as ScorecardsView).since).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    const days = await get("/api/evals/scorecards?target=builder&since=7d");
    expect(days.status).toBe(200);
    expect(((await days.json()) as ScorecardsView).since).not.toBeNull();
  });

  it("rejects a bucket other than week with 400", async () => {
    const res = await get("/api/evals/scorecards?bucket=day");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/week/);
  });

  it("rejects a bad bucket with 400 even when the target is unknown too", async () => {
    const res = await get("/api/evals/scorecards?target=nope&bucket=day");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/week/);
  });

  it("rejects a since that is not a time with 400", async () => {
    const res = await get("/api/evals/scorecards?since=yesterday-ish");
    expect(res.status).toBe(400);
  });

  it("answers 404 for a target that is no agent or team", async () => {
    expect((await get("/api/evals/scorecards?target=nope")).status).toBe(404);
    expect((await get("/api/evals/scorecards?target=team:nope")).status).toBe(
      404,
    );
  });

  it("needs the token", async () => {
    const res = await app.request(`${BASE}/api/evals/scorecards`);
    expect(res.status).toBe(401);
  });
});
