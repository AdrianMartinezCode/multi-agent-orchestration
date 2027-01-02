// GET /api/evals/labelling and PUT /api/evals/labelling/settings (L2): the
// judged items with their state, and the dispatcher's settings.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import { loadRubrics } from "../../../src/features/evals/adapters/out/fs/rubrics.ts";
import { lastFullWeek } from "../../../src/features/evals/domain/model/judge-week.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS, DEFINITIONS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { createApp } from "../../support/app.ts";
import { seedTask } from "../../support/seed-task.ts";
import { judge } from "./label-seed.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = AGENTS;
const sha = loadRubrics(DEFINITIONS).rubrics.get("overall")?.sha as string;
const STARTED = "2026-12-19T12:00:00.000Z";

let root: string;
let store: SqliteDatabase;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-labelling-route-"));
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

type View = {
  settings: object;
  today: { spentUsd: number; capUsd: number };
  counts: Record<string, number>;
  items: { taskId: string; state: string; startedAt?: string }[];
};

const get = (query = "") =>
  app.request(`${BASE}/api/evals/labelling${query}`, { headers: auth });
const view = async (query = ""): Promise<View> => {
  const res = await get(query);
  expect(res.status).toBe(200);
  return (await res.json()) as View;
};
const put = (body: unknown) =>
  app.request(`${BASE}/api/evals/labelling/settings`, {
    method: "PUT",
    headers: { ...auth, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function task(id: string, requestedBy = "human") {
  seedTask(store.tasks, { id, agent: "builder", requestedBy, input: "do it" });
}
function judged(id: string, hour = 10, rubric = "overall") {
  task(id);
  judge(store, id, "fail", {
    rubric,
    at: `2026-12-19T${hour}:00:00.000Z`,
  });
}
function job(taskId: string, state: "working" | "unsure" | "failed") {
  task(`t_label_${taskId}`, "evals:label");
  store.labelJobs.insert({
    id: `lj_${taskId}`,
    taskId,
    rubric: "overall",
    rubricSha: sha,
    attempt: 1,
    labelTaskId: `t_label_${taskId}`,
    state,
    verdict: state === "unsure" ? "unsure" : null,
    rationale: null,
    evidence: [],
    error: state === "failed" ? "boom" : null,
    model: null,
    createdAt: STARTED,
    endedAt: null,
  });
}
/** One item in each state, named after it. */
function oneOfEach() {
  for (const id of [
    "t_queued",
    "t_working",
    "t_labelled",
    "t_needs_human",
    "t_failed",
  ]) {
    judged(id);
  }
  job("t_working", "working");
  job("t_needs_human", "unsure");
  job("t_failed", "failed");
  store.evalLabels.add({
    id: "l_1",
    taskId: "t_labelled",
    rubric: "overall",
    verdict: "pass",
    by: "human",
    split: "dev",
    at: STARTED,
  });
}
const ONE_EACH = {
  queued: 1,
  working: 1,
  labelled: 1,
  needs_human: 1,
  failed: 1,
};
const DEFAULTS = { enabled: false, maxRunning: 2, dailyUsd: 5, taskUsd: 1 };

describe("GET /api/evals/labelling", () => {
  it("answers settings, today, counts and one item of each state", async () => {
    oneOfEach();
    const body = await view();
    expect(body.settings).toEqual(DEFAULTS);
    expect(body.today).toEqual({ spentUsd: 0, capUsd: 5 });
    expect(body.counts).toEqual(ONE_EACH);
    expect(body.items).toHaveLength(5);
    for (const item of body.items) expect(item.taskId).toBe(`t_${item.state}`);
  });

  it("answers in judging how the last week was judged", async () => {
    const { week, nextAt } = lastFullWeek(Date.now());
    store.judgeWeeks.add({
      week,
      finishedAt: STARTED,
      items: 150,
      done: 148,
      failed: 2,
    });
    expect(await view()).toMatchObject({
      judging: {
        week,
        items: 150,
        done: 148,
        failed: 2,
        finished: true,
        capped: false,
        nextAt,
      },
    });
  });

  it("gives a working item the time its labelling task started", async () => {
    oneOfEach();
    const { items } = await view();
    expect(items.find((i) => i.state === "working")?.startedAt).toBe(STARTED);
  });

  it("filters the items by ?state=", async () => {
    oneOfEach();
    const body = await view("?state=needs_human");
    expect(body.items.map((i) => i.taskId)).toEqual(["t_needs_human"]);
    expect(body.counts).toEqual(ONE_EACH);
  });

  it("counts and lists only the rubric of ?rubric=", async () => {
    judged("t_a");
    judged("t_b", 10, "covers-request");
    const body = await view("?rubric=covers-request");
    expect(body.counts.queued).toBe(1);
    expect(body.items.map((i) => i.taskId)).toEqual(["t_b"]);
  });

  it("pages with ?limit= and ?offset=", async () => {
    for (const [i, id] of ["t_a", "t_b", "t_c"].entries()) judged(id, 10 + i);
    const body = await view("?limit=1&offset=1");
    expect(body.items.map((i) => i.taskId)).toEqual(["t_b"]);
  });

  it("lists 50 items by default and 200 at most", async () => {
    for (let i = 0; i < 205; i++) judged(`t_${i}`);
    expect((await view()).items).toHaveLength(50);
    expect((await view("?limit=1000")).items).toHaveLength(200);
  });

  it.each([
    "state=nope",
    "limit=0",
    "limit=1.5",
    "limit=x",
    "offset=-1",
    "offset=1.5",
  ])("answers 400 with an error for %s", async (query) => {
    const res = await get(`?${query}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });
});

describe("PUT /api/evals/labelling/settings", () => {
  it.each([
    ["maxRunning", 0],
    ["maxRunning", 1.5],
    ["dailyUsd", 0],
    ["taskUsd", "1"],
    ["enabled", "yes"],
  ])(
    "answers 400 naming %s for %j and stores nothing",
    async (field, value) => {
      const res = await put({ [field]: value });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: expect.any(String),
        field,
      });
      expect(store.labelJobs.settings()).toEqual(DEFAULTS);
    },
  );

  it("answers 400 for a body that is not JSON", async () => {
    expect((await put("not json")).status).toBe(400);
  });

  it("stores a change, answers the settings and shows it on GET", async () => {
    const res = await put({ enabled: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...DEFAULTS, enabled: true });
    expect((await view()).settings).toEqual({ ...DEFAULTS, enabled: true });
  });
});
