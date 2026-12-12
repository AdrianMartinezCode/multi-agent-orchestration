// GET /api/metrics with &bucket= (series, failures, budgets) and
// GET /api/metrics/turns (redesign step 12; ADR 0115 addendum).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { TurnMetrics } from "../src/core/domain/metrics.ts";
import type { Attempt, Envelope } from "../src/core/domain/types.ts";
import type {
  MetricsResult,
  MetricsTurnRow,
} from "../src/ports/store/metrics.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

let store: SqliteStore;

beforeEach(() => {
  store = new SqliteStore(":memory:");
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  store.close();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));

const tell = (thread: string, to: string): Envelope =>
  store.enqueue({
    thread,
    from: "human",
    to,
    kind: "tell",
    body: "Hi",
    hops: 0,
  });

const turn = (
  msg: Envelope,
  metrics: Partial<TurnMetrics> = {},
  attempts?: Attempt[],
) => {
  store.claimNext(msg.to);
  store.saveTurn({
    messageId: msg.id,
    agent: msg.to,
    outputText: "ok",
    toolCalls: [],
    metrics: {
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      durationMs: 1000,
      ...metrics,
    },
  });
  store.complete(msg.id);
  store.steps.save(msg.id, [
    {
      kind: "model_call",
      round: 1,
      ...(attempts !== undefined && { attempts }),
    },
  ]);
};

const die = (msg: Envelope, reason = "boom") => {
  store.claimNext(msg.to);
  store.fail(msg.id, reason);
};

/** The same fixture as the roll-up tests: turns at 09:00, 11:30, 11:50 and a dead one at 11:45. */
function fixture() {
  at("2026-12-09T09:00:00.000Z");
  turn(tell("t1", "builder"), {
    model: "m1",
    costUsd: 1,
    inputTokens: 100,
    cachedTokens: 50,
    outputTokens: 10,
    durationMs: 1000,
    contextTokens: 20000,
    contextWindow: 1000000,
    peakRssBytes: 500,
    rssBytes: 400,
    cpuSeconds: 2,
  });
  at("2026-12-09T11:30:00.000Z");
  turn(
    tell("t1", "reviewer"),
    { model: "m2", costUsd: 0.5, durationMs: 3000 },
    [
      { model: "m1", outcome: "failed", reason: "rate_limit" },
      { model: "m2", outcome: "ok" },
    ],
  );
  at("2026-12-09T11:45:00.000Z");
  die(tell("t1", "reviewer"), "model gave up");
  at("2026-12-09T11:50:00.000Z");
  turn(tell("t2", "builder"), { model: "m1", costUsd: 0.25, durationMs: 2000 });
  at("2026-12-09T12:00:00.000Z");
}

const rollup = (q: {
  bucket?: "30m" | "1h" | "1d";
  scope?: string;
  since?: string;
}): MetricsResult => store.metrics({ by: "agent", ...q });

describe("metrics series", () => {
  beforeEach(fixture);

  it("buckets cost, turns and failed turns by the hour, zeros included", () => {
    const { series } = rollup({
      bucket: "1h",
      since: "2026-12-09T09:00:00.000Z",
    });
    expect(series).toEqual([
      { at: "2026-12-09T09:00:00.000Z", costUsd: 1, turns: 1, failed: 0 },
      { at: "2026-12-09T10:00:00.000Z", costUsd: 0, turns: 0, failed: 0 },
      { at: "2026-12-09T11:00:00.000Z", costUsd: 0.75, turns: 3, failed: 1 },
      { at: "2026-12-09T12:00:00.000Z", costUsd: 0, turns: 0, failed: 0 },
    ]);
  });

  it("buckets by 30 minutes and by the UTC day", () => {
    const half = rollup({
      bucket: "30m",
      since: "2026-12-09T11:00:00.000Z",
    }).series;
    expect(half?.map((p) => [p.at, p.turns])).toEqual([
      ["2026-12-09T11:00:00.000Z", 0],
      ["2026-12-09T11:30:00.000Z", 3],
      ["2026-12-09T12:00:00.000Z", 0],
    ]);
    const day = rollup({ bucket: "1d", since: "2026-12-08T10:00:00.000Z" });
    expect(day.series).toEqual([
      { at: "2026-12-08T00:00:00.000Z", costUsd: 0, turns: 0, failed: 0 },
      { at: "2026-12-09T00:00:00.000Z", costUsd: 1.75, turns: 4, failed: 1 },
    ]);
  });

  it("puts a fact on a bucket's start edge in that bucket", () => {
    at("2026-12-10T10:59:59.999Z");
    turn(tell("t3", "builder"), { costUsd: 2 });
    at("2026-12-10T11:00:00.000Z");
    turn(tell("t3", "builder"), { costUsd: 3 });
    const { series } = rollup({
      bucket: "1h",
      since: "2026-12-10T10:00:00.000Z",
    });
    expect(series).toEqual([
      { at: "2026-12-10T10:00:00.000Z", costUsd: 2, turns: 1, failed: 0 },
      { at: "2026-12-10T11:00:00.000Z", costUsd: 3, turns: 1, failed: 0 },
    ]);
  });

  it("runs from the first to the last fact when there is no range", () => {
    const { series } = rollup({ bucket: "1h" });
    expect(series?.map((p) => p.at)).toEqual([
      "2026-12-09T09:00:00.000Z",
      "2026-12-09T10:00:00.000Z",
      "2026-12-09T11:00:00.000Z",
    ]);
  });

  it("follows the scope", () => {
    const { series } = rollup({
      bucket: "1d",
      scope: "thread:t2",
      since: "2026-12-09T00:00:00.000Z",
    });
    expect(series).toEqual([
      { at: "2026-12-09T00:00:00.000Z", costUsd: 0.25, turns: 1, failed: 0 },
    ]);
  });

  it("answers empty arrays, not an error, for an empty range", () => {
    const r = rollup({ bucket: "1h", since: "2026-12-11T00:00:00.000Z" });
    expect(r.series).toEqual([]);
    expect(r.failures).toEqual([]);
    expect(r.budgets).toEqual([]);
    expect(r.summary.turns).toBe(0);
  });

  it("refuses a range that would need too many buckets", () => {
    expect(() =>
      rollup({ bucket: "30m", since: "2020-01-01T00:00:00.000Z" }),
    ).toThrow(/too many buckets/);
  });

  it("leaves series, failures and budgets out without a bucket", () => {
    const r = rollup({});
    expect(r).not.toHaveProperty("series");
    expect(r).not.toHaveProperty("failures");
    expect(r).not.toHaveProperty("budgets");
  });
});

describe("metrics failures", () => {
  beforeEach(fixture);

  it("lists dead deliveries and retried turns, newest first", () => {
    at("2026-12-09T11:55:00.000Z");
    const retried = tell("t2", "builder");
    store.claimNext("builder");
    store.release(retried.id, "timeout");
    turn(retried, { costUsd: 0.1 });
    at("2026-12-09T12:00:00.000Z");
    const { failures } = rollup({ bucket: "1h" });
    expect(failures).toEqual([
      {
        at: "2026-12-09T11:55:00.000Z",
        kind: "turn",
        agent: "builder",
        thread: "t2",
        text: "timeout",
      },
      {
        at: "2026-12-09T11:45:00.000Z",
        kind: "delivery",
        agent: "reviewer",
        thread: "t1",
        text: "model gave up",
      },
    ]);
  });

  it("counts only dead deliveries as failed in the series", () => {
    at("2026-12-09T11:55:00.000Z");
    const retried = tell("t2", "builder");
    store.claimNext("builder");
    store.release(retried.id, "timeout");
    turn(retried);
    const { series } = rollup({
      bucket: "1h",
      since: "2026-12-09T11:00:00.000Z",
    });
    expect(series?.[0]).toMatchObject({ turns: 4, failed: 1 });
  });

  it("keeps the 50 newest and leaves the total to summary.failedTurns", () => {
    for (let i = 0; i < 55; i++) {
      at(`2026-12-09T12:${String(i).padStart(2, "0")}:00.000Z`);
      die(tell("t9", "builder"), `e${i}`);
    }
    const r = rollup({ bucket: "1h" });
    expect(r.failures).toHaveLength(50);
    expect(r.failures?.[0]?.text).toBe("e54");
    expect(r.summary.failedTurns).toBe(56);
  });
});

describe("metrics budgets", () => {
  it("lists the tasks in range that have a budget, by cost", () => {
    at("2026-12-09T10:00:00.000Z");
    const a = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "A",
      budgetUsd: 2,
    });
    store.tasks.addCost(a.id, 0.5);
    const b = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "B",
      budgetUsd: 1,
    });
    store.tasks.addCost(b.id, 0.9);
    store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "No budget",
    });
    expect(rollup({ bucket: "1h" }).budgets).toEqual([
      { task: b.id, costUsd: 0.9, budgetUsd: 1 },
      { task: a.id, costUsd: 0.5, budgetUsd: 2 },
    ]);
    at("2026-12-09T12:00:00.000Z");
    expect(
      rollup({ bucket: "1h", since: "2026-12-09T11:00:00.000Z" }).budgets,
    ).toEqual([]);
  });
});

describe("GET /api/metrics/turns", () => {
  beforeEach(fixture);

  const rows = (q: Parameters<SqliteStore["metricsTurns"]>[0] = {}) =>
    store.metricsTurns(q).rows;

  it("answers one row per turn, newest first, with what it used", () => {
    const all = rows();
    expect(all.map((r) => [r.at, r.agent, r.failed])).toEqual([
      ["2026-12-09T11:50:00.000Z", "builder", false],
      ["2026-12-09T11:45:00.000Z", "reviewer", true],
      ["2026-12-09T11:30:00.000Z", "reviewer", false],
      ["2026-12-09T09:00:00.000Z", "builder", false],
    ]);
    const first = rows({
      agent: "builder",
      since: "2026-12-09T08:00:00.000Z",
    })[1];
    expect(first).toMatchObject({
      thread: "t1",
      model: "m1",
      attempts: 1,
      fallbacks: 0,
      tokens: { in: 100, cached: 50, out: 10 },
      costUsd: 1,
      durationMs: 1000,
      context: { used: 20000, window: 1000000 },
      rssBytes: 400,
      peakRssBytes: 500,
      cpuSeconds: 2,
    });
    expect(first?.message).toEqual(expect.any(String));
    expect(first).not.toHaveProperty("error");
  });

  it("carries the chain's attempts and the error of a dead delivery", () => {
    const reviewer = rows({ agent: "reviewer" });
    expect(reviewer[1]).toMatchObject({
      attempts: 2,
      fallbacks: 1,
      model: "m2",
    });
    expect(reviewer[0]).toMatchObject({
      failed: true,
      error: "model gave up",
      attempts: 1,
    });
    expect(reviewer[0]).not.toHaveProperty("model");
    expect(reviewer[0]).not.toHaveProperty("tokens");
  });

  it("carries the error of a turn that was retried", () => {
    at("2026-12-09T11:55:00.000Z");
    const retried = tell("t2", "builder");
    store.claimNext("builder");
    store.release(retried.id, "timeout");
    turn(retried);
    expect(rows({ thread: "t2" })[0]).toMatchObject({
      failed: false,
      error: "timeout",
    });
  });

  it("filters by thread and range, and limits", () => {
    expect(rows({ thread: "t2" })).toHaveLength(1);
    expect(rows({ since: "2026-12-09T11:40:00.000Z" })).toHaveLength(2);
    expect(rows({ limit: 3 }).map((r) => r.at)).toEqual([
      "2026-12-09T11:50:00.000Z",
      "2026-12-09T11:45:00.000Z",
      "2026-12-09T11:30:00.000Z",
    ]);
  });

  it("answers an empty list for an empty range", () => {
    expect(rows({ agent: "nobody" })).toEqual([]);
  });
});

describe("routes", () => {
  let root: string;
  let app: Hono;

  const get = async (path: string) => {
    const res = await app.request(`http://127.0.0.1:7777${path}`, {
      headers: { authorization: "Bearer test-token" },
    });
    return { status: res.status, body: (await res.json()) as never };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "metrics-series-"));
    const agentsDir = join(root, "agents");
    mkdirSync(join(agentsDir, "builder"), { recursive: true });
    writeFileSync(join(agentsDir, "builder", "agent.md"), "---\n---\nHi.\n");
    app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir,
      token: "test-token",
      port: 7777,
      ...prolog(agentsDir),
    });
    fixture();
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("adds series, failures and budgets for a bucket", async () => {
    const { status, body } = await get("/api/metrics?bucket=1h&since=24h");
    const r = body as MetricsResult;
    expect(status).toBe(200);
    expect(r.series?.at(-1)?.at).toBe("2026-12-09T12:00:00.000Z");
    expect(r.failures).toHaveLength(1);
    expect(r.budgets).toEqual([]);
  });

  it("answers 400 for a bad bucket or a range that needs too many", async () => {
    expect((await get("/api/metrics?bucket=5m")).status).toBe(400);
    const long = await get("/api/metrics?bucket=30m&since=2020-01-01");
    expect(long.status).toBe(400);
  });

  it("answers per-turn rows for the agent, thread and limit", async () => {
    const { status, body } = await get(
      "/api/metrics/turns?agent=reviewer&thread=t1&limit=1",
    );
    expect(status).toBe(200);
    const rows = (body as { rows: MetricsTurnRow[] }).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.failed).toBe(true);
  });

  it("answers 50 rows by default and 400 for a bad limit or since", async () => {
    expect(
      ((await get("/api/metrics/turns")).body as { rows: unknown[] }).rows,
    ).toHaveLength(4);
    expect((await get("/api/metrics/turns?limit=0")).status).toBe(400);
    expect((await get("/api/metrics/turns?limit=x")).status).toBe(400);
    expect((await get("/api/metrics/turns?since=never")).status).toBe(400);
  });
});
