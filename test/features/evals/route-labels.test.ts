// POST /api/evals/labels, GET /api/evals/labels/queue and GET
// /api/evals/calibration (ADR 0162 §5): the human's labels in, the queue and the
// calibration rows out. Rubrics are the real ones of this repo.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/adapters/http/app.ts";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../../../src/adapters/system/ids.ts";
import type {
  EvalCalibrationRow,
  EvalLabelQueueItem,
} from "../../../src/contract/evals.ts";
import { systemClock } from "../../clock.ts";
import { prolog } from "../../prolog.ts";
import { idsIn, judge, MODEL, rate, SHA, seedTask } from "./label-seed.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };
const agentsDir = resolve("agents");

let root: string;
let store: SqliteStore;
let app: Hono;
let db: ReturnType<typeof openDatabase>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-labels-route-"));
  store = new SqliteStore(join(root, "agents.db"));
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
    expect(store.evals.labels("overall")).toMatchObject([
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
    expect(store.evals.labels()).toEqual([]);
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
    judge(store.evals, "t_a", "pass", { at: "2026-12-19T10:00:00.000Z" });
    judge(store.evals, "t_b", "fail", { at: "2026-12-19T09:00:00.000Z" });
    judge(store.evals, "t_c", "pass", { at: "2026-12-19T11:00:00.000Z" });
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
      judge(store.evals, id, "pass");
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

describe("GET /api/evals/calibration", () => {
  function twenty() {
    for (const [i, id] of idsIn("dev", 20).entries()) {
      seedTask(db, id);
      judge(store.evals, id, i < 10 ? "pass" : "fail");
      // The human disagrees with the judge on two of them.
      const real =
        i === 0 ? "fail" : i === 10 ? "pass" : i < 10 ? "pass" : "fail";
      store.evals.addLabel({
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
