// POST /api/evals/labels, GET /api/evals/labels/queue and GET
// /api/evals/calibration (ADR 0162 §5): the human's labels in, the queue and the
// calibration rows out. Rubrics are the real ones of this repo.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../../src/adapters/out/system/ids.ts";
import type {
  EvalCalibrationRow,
  EvalLabelQueueItem,
} from "../../../src/contract/evals.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { createApp } from "../../support/app.ts";
import { idsIn, judge, MODEL, rate, SHA, seedTask } from "./label-seed.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = AGENTS;

let root: string;
let store: SqliteDatabase;
let app: Hono;
let db: ReturnType<typeof openDatabase>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-labels-route-"));
  store = new SqliteDatabase(join(root, "agents.db"));
  // A second connection to the same file seeds tasks and ratings.
  db = openDatabase(join(root, "agents.db"));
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
  db.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string) => app.request(`${BASE}${path}`, { headers: auth });
const post = (body: unknown) =>
  app.request(`${BASE}/api/evals/labels`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/evals/labels", () => {
  it("writes a label by human and answers with the split", async () => {
    const [id] = idsIn("dev", 1) as [string];
    seedTask(db, id);
    const res = await post({ task_id: id, rubric: "overall", verdict: "pass" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ split: "dev" });
    expect(store.evalLabels.list("overall")).toMatchObject([
      { taskId: id, verdict: "pass", by: "human", split: "dev" },
    ]);
  });

  it("answers 400 naming verdict for a verdict that is not pass or fail", async () => {
    seedTask(db, "t_a");
    const res = await post({
      task_id: "t_a",
      rubric: "overall",
      verdict: "maybe",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/verdict/);
    expect(store.evalLabels.list()).toEqual([]);
  });

  it("answers a label error with status 400 and only its message in the body", async () => {
    seedTask(db, "t_a");
    const res = await post({
      task_id: "t_a",
      rubric: "overall",
      verdict: "maybe",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "verdict must be pass or fail" });
  });

  it("answers 400 naming the field for a missing field, an unknown task or an unknown rubric", async () => {
    seedTask(db, "t_a");
    const error = async (body: unknown) => {
      const res = await post(body);
      expect(res.status).toBe(400);
      return ((await res.json()) as { error: string }).error;
    };
    expect(await error({ rubric: "overall", verdict: "pass" })).toMatch(
      /task_id/,
    );
    expect(await error({ task_id: "t_a", verdict: "pass" })).toMatch(/rubric/);
    expect(
      await error({ task_id: "t_none", rubric: "overall", verdict: "pass" }),
    ).toMatch(/task_id/);
    expect(
      await error({ task_id: "t_a", rubric: "nope", verdict: "pass" }),
    ).toMatch(/rubric/);
    expect(await error("not json")).toMatch(/JSON/i);
  });

  it("needs the token", async () => {
    const res = await app.request(`${BASE}/api/evals/labels`, {
      method: "POST",
      body: "{}",
    });
    expect(res.status).toBe(401);
  });
});

describe("GET /api/evals/labels/queue", () => {
  it("lists judged items without a human label, disagreements first", async () => {
    for (const id of ["t_a", "t_b", "t_c"]) seedTask(db, id);
    judge(store, "t_a", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(store, "t_b", "fail", { at: "2026-12-19T09:00:00.000Z" });
    judge(store, "t_c", "pass", { at: "2026-12-19T11:00:00.000Z" });
    rate(db, "t_b", "alice", "good");
    await post({ task_id: "t_c", rubric: "overall", verdict: "pass" });
    const res = await get("/api/evals/labels/queue");
    expect(res.status).toBe(200);
    const queue = (await res.json()) as EvalLabelQueueItem[];
    expect(queue.map((q) => q.taskId)).toEqual(["t_b", "t_a"]);
    expect(queue[0]).toMatchObject({
      verdict: "fail",
      feedback: "good",
      disagrees: true,
      rubricSha: SHA,
      judgeModel: MODEL,
    });
  });

  it("honours limit and refuses one that is not a whole number above 0", async () => {
    for (const id of ["t_a", "t_b", "t_c"]) {
      seedTask(db, id);
      judge(store, id, "pass");
    }
    const two = (await (
      await get("/api/evals/labels/queue?limit=2")
    ).json()) as unknown[];
    expect(two).toHaveLength(2);
    for (const bad of ["0", "x", "-1", "1.5"]) {
      const res = await get(`/api/evals/labels/queue?limit=${bad}`);
      expect(res.status, bad).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(/limit/);
    }
  });
});

describe("GET /api/evals/labels/count", () => {
  const count = async (): Promise<number> => {
    const res = await get("/api/evals/labels/count");
    expect(res.status).toBe(200);
    return ((await res.json()) as { total: number }).total;
  };
  const queueLength = async (): Promise<number> =>
    (
      (await (
        await get("/api/evals/labels/queue?limit=100000")
      ).json()) as unknown[]
    ).length;
  const label = (id: string, taskId: string, by: string) =>
    store.evalLabels.add({
      id,
      taskId,
      rubric: "overall",
      verdict: "pass",
      by,
      split: "dev",
      at: "2026-12-19T10:00:00.000Z",
    });

  function seedMixed() {
    const ids = ["t_a", "t_b", "t_c", "t_d", "t_e", "t_f"];
    for (const id of ids) {
      seedTask(db, id);
      judge(store, id, "pass");
    }
    label("l_1", "t_a", "human");
    label("l_2", "t_b", "human");
    label("l_3", "t_c", "feedback");
    label("l_4", "t_d", "agent");
    return ids;
  }

  it("counts the items the queue holds, those only a human label takes out", async () => {
    seedMixed();
    const queue = await queueLength();
    expect(queue).toBe(4);
    expect(await count()).toBe(queue);
  });

  it("is 0 with nothing judged, and needs the token", async () => {
    expect(await count()).toBe(0);
    expect((await app.request(`${BASE}/api/evals/labels/count`)).status).toBe(
      401,
    );
  });

  it("drops by one when the human labels a waiting item", async () => {
    seedMixed();
    const before = await count();
    expect(
      (await post({ task_id: "t_e", rubric: "overall", verdict: "pass" }))
        .status,
    ).toBe(200);
    expect(await count()).toBe(before - 1);
    expect(await count()).toBe(await queueLength());
  });

  it("is the whole number of waiting items when there are more than 500", async () => {
    const WAITING = 520;
    db.transaction(() => {
      for (let i = 0; i < WAITING; i++) seedTask(db, `t_many_${i}`);
    })();
    for (let i = 0; i < WAITING; i++) judge(store, `t_many_${i}`, "pass");
    expect(await count()).toBe(WAITING);
  });
});

describe("GET /api/evals/calibration", () => {
  function twenty() {
    for (const [i, id] of idsIn("dev", 20).entries()) {
      seedTask(db, id);
      judge(store, id, i < 10 ? "pass" : "fail");
      // The human disagrees with the judge on two of them.
      const real =
        i === 0 ? "fail" : i === 10 ? "pass" : i < 10 ? "pass" : "fail";
      store.evalLabels.add({
        id: `l_${i}`,
        taskId: id,
        rubric: "overall",
        verdict: real,
        by: "human",
        split: "dev",
        at: "2026-12-19T10:00:00.000Z",
      });
    }
  }

  it("given 20 dev pairs, then the row has n 20 and the flag", async () => {
    twenty();
    const res = await get("/api/evals/calibration");
    expect(res.status).toBe(200);
    const rows = (await res.json()) as EvalCalibrationRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rubric: "overall",
      rubricSha: SHA,
      judgeModel: MODEL,
      n: 20,
      tp: 9,
      fn: 1,
      tn: 9,
      fp: 1,
      calibrated: true,
    });
    expect(rows[0]?.tpr).toBeCloseTo(0.9);
  });

  it("narrows to one rubric with ?rubric=", async () => {
    twenty();
    expect(
      (await (
        await get("/api/evals/calibration?rubric=overall")
      ).json()) as unknown[],
    ).toHaveLength(1);
    expect(
      await (await get("/api/evals/calibration?rubric=covers-request")).json(),
    ).toEqual([]);
  });

  it("is empty with nothing judged, and needs the token", async () => {
    expect(await (await get("/api/evals/calibration")).json()).toEqual([]);
    expect((await app.request(`${BASE}/api/evals/calibration`)).status).toBe(
      401,
    );
  });
});
