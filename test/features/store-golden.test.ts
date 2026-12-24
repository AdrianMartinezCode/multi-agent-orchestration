// Records what every `GET /api/*` route answers on the seeded demo database
// (scripts/seed-demo.ts), and the database tab's table list, before the
// `Store` is split into repositories (hexagonal phase 7, ADR 0142). The route
// list comes from the router: a new GET /api route that is not in ROUTES below
// fails the first test, so it cannot ship unpinned. The seed runs with
// test/fixtures/fixed-seed.mjs (a stepped clock and counted ids), so the store
// lists its rows in one order; ids and times are still masked, so a change in
// the number of clock or id calls does not touch the golden. Definitions (agents, teams, workflows) are a small fixed fixture, not this
// repo's folders, so editing an agent does not touch this golden.
// GOLDEN_RECORD=1 rewrites test/features/store-golden.json (then run
// pnpm format); otherwise any difference fails. Record with
// `pnpm golden:record test/features/store-golden.test.ts`.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/adapters/http/app.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { isFinal, type TaskState } from "../../src/core/domain/task.ts";
import { loadRubrics } from "../../src/features/evals/adapters/rubrics.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

const REPO = resolve(import.meta.dirname, "..", "..");
const BASE = "http://127.0.0.1:7777";
const AUTH = { authorization: "Bearer t" };
const check = golden(join(import.meta.dirname, "store-golden.json"));

let root: string;
let store: SqliteStore;
let app: Hono;

/** What the URLs of one route need to know about the seeded data. */
type Seen = {
  agents: string[];
  threads: string[];
  tasks: { id: string; final: boolean }[];
  tables: string[];
  workflows: string[];
};

/**
 * Every GET /api route and the requests that pin it. The lists are what the
 * page and the CLI send, plus the error answers (400, 404) of each.
 */
const ROUTES: Record<string, (s: Seen) => string[]> = {
  "/api/agents": () => ["/api/agents"],
  "/api/agents/:id": (s) =>
    [...s.agents, "nobody"].map((a) => `/api/agents/${a}`),
  "/api/agents/:id/turns/:messageId/steps": (s) =>
    [...s.agents, "nobody"].map((a) => `/api/agents/${a}/turns/nope/steps`),
  "/api/models": () => ["/api/models"],
  "/api/plugins": () => ["/api/plugins"],
  "/api/log": () => [
    "/api/log",
    "/api/log?thread=t-demo-plan",
    "/api/log?limit=5",
    "/api/log?limit=0",
  ],
  "/api/events": () => ["/api/events"],
  "/api/teams": () => ["/api/teams"],
  "/api/threads": () => [
    "/api/threads",
    "/api/threads?limit=2",
    "/api/threads?limit=0",
  ],
  "/api/threads/:id/graph": (s) =>
    [...s.threads, "nope"].map((t) => `/api/threads/${t}/graph`),
  "/api/threads/:id/subagents": (s) => [
    ...s.threads.map(
      (t) =>
        `/api/threads/${t}/subagents?agent=researcher&type=research-worker`,
    ),
    "/api/threads/t-demo-plan/subagents",
    "/api/threads/nope/subagents?agent=researcher&type=research-worker",
  ],
  "/api/threads/:id/metrics": (s) =>
    [...s.threads, "nope"].map((t) => `/api/threads/${t}/metrics`),
  "/api/threads/:id/messages": (s) => [
    ...[...s.threads, "nope"].map((t) => `/api/threads/${t}/messages`),
    "/api/threads/t-demo-plan/messages?a=lead&b=researcher",
    "/api/threads/t-demo-plan/messages?a=lead",
  ],
  "/api/metrics": () => [
    "/api/metrics",
    "/api/metrics?by=thread",
    "/api/metrics?by=task",
    "/api/metrics?by=model",
    "/api/metrics?by=agent&scope=thread:t-demo-plan",
    "/api/metrics?by=agent&scope=agent:lead",
    "/api/metrics?by=agent&since=2000-01-01",
    "/api/metrics?by=nope",
    "/api/metrics?scope=nope",
    "/api/metrics?since=nope",
  ],
  "/api/metrics/turns": () => [
    "/api/metrics/turns",
    "/api/metrics/turns?limit=3",
    "/api/metrics/turns?agent=researcher",
    "/api/metrics/turns?thread=t-demo-plan",
    "/api/metrics/turns?limit=0",
  ],
  "/api/gate/decisions": () => [
    "/api/gate/decisions?limit=3",
    "/api/gate/decisions?agent=lead&decision=ask,deny&limit=2",
    "/api/gate/decisions?decision=nope",
  ],
  "/api/gate/decisions/:id": () => [
    "/api/gate/decisions/1",
    "/api/gate/decisions/99999",
  ],
  "/api/gate/decisions/:id/trace": () => [
    "/api/gate/decisions/1/trace",
    "/api/gate/decisions/99999/trace",
  ],
  // The rules routes read the repo's real rules: hashes and clause counts are
  // masked, and the entity asked is one with no clauses, so editing a rule
  // never changes this golden.
  "/api/gate/rules": () => ["/api/gate/rules"],
  "/api/gate/rules/:entity": () => [
    "/api/gate/rules/team:dev",
    "/api/gate/rules/nope",
  ],
  "/api/gate/rules/affected": () => ["/api/gate/rules/affected?rule=x"],
  "/api/settings/gate-traces": () => ["/api/settings/gate-traces"],
  "/api/db": () => ["/api/db"],
  "/api/db/:table": (s) => [
    ...s.tables.map((t) => `/api/db/${t}`),
    "/api/db/messages?limit=2",
    "/api/db/nope",
  ],
  "/api/approvals": () => ["/api/approvals"],
  "/api/questions": () => ["/api/questions"],
  "/api/feedback": () => ["/api/feedback"],
  "/api/feedback/:id": () => ["/api/feedback/fb_00000000"],
  // A scorecard holds git history, so only the rejected calls are recorded;
  // test/features/evals/scorecards-route.test.ts covers the rest.
  "/api/evals/scorecards": () => [
    "/api/evals/scorecards?target=nope",
    "/api/evals/scorecards?bucket=day",
  ],
  // The runs of a fresh store are empty; test/features/evals/runs-route.test.ts
  // covers a stored run.
  "/api/evals/runs": () => ["/api/evals/runs"],
  "/api/evals/runs/:id": () => ["/api/evals/runs/e_00000000"],
  // Nothing is judged in a fresh store; test/features/evals/route-labels.test.ts
  // covers the rows.
  "/api/evals/labels/queue": () => [
    "/api/evals/labels/queue",
    "/api/evals/labels/queue?limit=0",
  ],
  "/api/evals/labels/count": () => ["/api/evals/labels/count"],
  "/api/evals/calibration": () => ["/api/evals/calibration"],
  // The demo definitions hold no rubric file, so its unlabelled items are
  // `failed`; test/features/evals/route-labelling.test.ts covers the states.
  "/api/evals/labelling": () => [
    "/api/evals/labelling",
    "/api/evals/labelling?state=nope",
  ],
  // The inbox of a fresh store is empty; test/features/evals/reports-route.test.ts
  // covers the rows.
  "/api/evals/reports": () => ["/api/evals/reports"],
  "/api/evals/reports/:id": () => ["/api/evals/reports/rp_00000000"],
  // The overview holds this machine's memory and Claude folders, so only the
  // rejected call is recorded (ADR 0151); test/memory-claude-adapters.test.ts
  // covers the rest.
  "/api/memory": () => [],
  "/api/memory/changes": () => [],
  "/api/memory/claude": () => ["/api/memory/claude"],
  "/api/tasks": () => [
    "/api/tasks",
    "/api/tasks?limit=3",
    "/api/tasks?limit=0",
  ],
  "/api/tasks/:id": (s) =>
    [...s.tasks.map((t) => t.id), "t_00000000"].map((t) => `/api/tasks/${t}`),
  "/api/tasks/:id/plan": (s) =>
    [...s.tasks.map((t) => t.id), "t_00000000"].map(
      (t) => `/api/tasks/${t}/plan`,
    ),
  // A stream of a task that is not final never ends: only its head is kept.
  "/api/tasks/:id/stream": (s) => [
    ...s.tasks.map((t) => `/api/tasks/${t.id}/stream`),
    "/api/tasks/t_00000000/stream",
  ],
  "/api/workflows": () => ["/api/workflows"],
  "/api/workflows/:name": (s) =>
    [...s.workflows, "nope"].map((w) => `/api/workflows/${w}`),
};

/** The GET routes under /api that the app registered, by pattern. */
function getApiRoutes(a: Hono): string[] {
  const found = a.routes
    .filter((r) => r.method === "GET" || r.method === "ALL")
    .map((r) => r.path)
    .filter((p) => p === "/api" || p.startsWith("/api/"));
  return [...new Set(found)].sort();
}

const put = (path: string, text: string) => {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const agentMd = (id: string, front = "") =>
  put(
    `agents/${id}/agent.md`,
    `---\nmodel: default\n${front}---\nYou are ${id}.\n`,
  );

/** The agents, team and two workflows the seed's tasks and runs name. */
function writeDefinitions() {
  for (const id of ["lead", "researcher", "architect", "builder"]) {
    agentMd(id);
  }
  for (const id of ["planner", "scout", "verifier", "reviewer"]) agentMd(id);
  put(
    "teams/dev/team.md",
    "---\nname: Software development\ndescription: Hands a change from request to branch.\nlead: lead\nmembers: [architect, builder, planner, scout, verifier, reviewer]\nworkflows: [adaptive-change, verify-change]\n---\nThe lead hands each step to one member.\n",
  );
  put(
    "workflows/adaptive-change/WORKFLOW.md",
    "---\nname: adaptive-change\ndescription: Adaptive change\nkind: adaptive\nplanner: planner\nmax_steps: 3\napproval: above-size\napprove_above: trivial\n---\nBody.\n",
  );
  const template = (name: string, when: string, agent: string, extra = "") =>
    put(
      `workflows/adaptive-change/${name}.md`,
      `---\nname: ${name}\ndescription: Step ${name}\nwhen: ${when}\nagent: ${agent}\n${extra}---\nDo ${name}.\n`,
    );
  template("scout", "large", "scout");
  template("spec", "small and up", "architect");
  template("build", "always", "builder", "writes: true\n");
  template("review", "small and up", "reviewer", "checks: true\n");
  put(
    "workflows/verify-change/WORKFLOW.md",
    "---\nname: verify-change\ndescription: Make until checked\nkind: verification-loop\n---\nLoop body.\n",
  );
  const step = (name: string, front: string) =>
    put(
      `workflows/verify-change/${name}.md`,
      `---\nname: ${name}\ndescription: ${name} step\n${front}---\nDo ${name}.\n`,
    );
  step(
    "make",
    "agent: builder\nrole: maker\ncriteria: criteria.md\norder: 1\n",
  );
  step(
    "checks",
    "agent: verifier\nrole: verifier\ncheck: executable\norder: 2\n",
  );
  step("review", "agent: reviewer\nrole: verifier\norder: 3\n");
  step("criteria", "order: 4\n");
}

type Answer = { status: number; type: string; body: unknown };

/** One request; an event stream is read to its end only when `whole`, else its head. */
async function ask(url: string, whole: boolean): Promise<Answer> {
  const res = await app.request(`${BASE}${url}`, { headers: AUTH });
  const type = res.headers.get("content-type") ?? "";
  if (type.startsWith("text/event-stream")) {
    if (!whole) {
      await res.body?.cancel();
      return { status: res.status, type, body: null };
    }
    return { status: res.status, type, body: await res.text() };
  }
  return { status: res.status, type, body: await res.json() };
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "store-golden-"));
  writeDefinitions();
  const db = join(root, "agents.db");
  execFileSync(
    join(REPO, "node_modules", ".bin", "tsx"),
    [
      "--import",
      join(REPO, "test", "fixtures", "fixed-seed.mjs"),
      join(REPO, "scripts", "seed-demo.ts"),
      db,
    ],
    { cwd: root, stdio: "pipe", timeout: 90_000 },
  );
  store = new SqliteStore(db);
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: join(root, "agents"),
    memoryRoot: join(root, "memory"),
    token: "t",
    port: 7777,
    ...prolog(join(root, "agents")),
  });
}, 120_000);

afterAll(() => {
  store?.close();
  rmSync(root, { recursive: true, force: true });
});

describe("store golden (before phase 7)", () => {
  it("pins every GET /api route", () => {
    expect(Object.keys(ROUTES).sort()).toEqual(getApiRoutes(app));
  });

  it("answers each route as recorded on the demo database", async () => {
    const seen = async <T>(url: string) => (await ask(url, true)).body as T;
    const agents = (await seen<{ id: string }[]>("/api/agents")).map(
      (a) => a.id,
    );
    const threads = (await seen<{ id: string }[]>("/api/threads"))
      .map((t) => t.id)
      .sort();
    const tasks = (
      await seen<{ id: string; state: string }[]>("/api/tasks")
    ).map((t) => ({
      id: t.id,
      final: isFinal(t.state as TaskState),
    }));
    const tables = (await seen<{ name: string }[]>("/api/db")).map(
      (t) => t.name,
    );
    const workflows = (
      await seen<{ workflows: { name: string }[] }>("/api/workflows")
    ).workflows
      .map((w) => w.name)
      .sort();
    const world: Seen = { agents, threads, tasks, tables, workflows };
    const finals = new Set(tasks.filter((t) => t.final).map((t) => t.id));

    // Approval ids are 8 random hex digits, which the shared masker leaves.
    const approvalIds = store.approvals.pending().map((a) => a.id);
    const rubricShas = [...loadRubrics(REPO).rubrics.values()].map(
      (r) => [r.name, r.sha] as const,
    );
    const maskApprovals = <T>(value: T): T => {
      let text = JSON.stringify(value);
      // The seed labels against the rubric as it is, so editing it changes nothing here.
      for (const [name, sha] of rubricShas) {
        text = text.replaceAll(sha, `<sha:${name}>`);
      }
      approvalIds.forEach((id, i) => {
        text = text.replaceAll(id, `<approval${i}>`);
      });
      return JSON.parse(text) as T;
    };
    const masker = new Masker(root);
    for (const [pattern, urls] of Object.entries(ROUTES)) {
      const answers = [];
      for (const url of urls(world)) {
        const id = /^\/api\/tasks\/(t_\w+)\/stream$/.exec(url)?.[1];
        const whole = id !== undefined && finals.has(id);
        answers.push({ url, ...(await ask(url, whole)) });
      }
      check(`GET ${pattern}`, masker.mask(maskApprovals(answers)));
    }
  }, 60_000);
});
