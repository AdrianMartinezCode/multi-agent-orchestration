// GET /api/metrics rolls turns, chain attempts, failed deliveries and tasks up
// by agent, thread, task or model (redesign step 11; ADR 0115 addendum).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { resolveSince } from "../src/adapters/http/metrics-route.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { TurnMetrics } from "../src/core/domain/metrics.ts";
import type { Attempt, Envelope } from "../src/core/domain/types.ts";
import type { MetricsResult } from "../src/ports/store/metrics.ts";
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
  attempts?: Attempt[] | null,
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
  if (attempts !== null) {
    store.steps.save(msg.id, [
      {
        kind: "model_call",
        round: 1,
        ...(attempts !== undefined && { attempts }),
      },
    ]);
  }
};

/** A delivery that ran once and then died. */
const die = (msg: Envelope, reason = "boom") => {
  store.claimNext(msg.to);
  store.fail(msg.id, reason);
};

const rollup = (q: {
  by: "agent" | "thread" | "task" | "model";
  scope?: string;
  since?: string;
}): MetricsResult => store.metrics(q);

const row = (r: MetricsResult, key: string) => {
  const found = r.rows.find((x) => x.key === key);
  if (!found) throw new Error(`no row ${key}`);
  return found;
};

/** The fixture: two threads, three agents, one chain fallback and one dead message. */
function fixture() {
  at("2026-12-09T09:00:00.000Z");
  const b1 = tell("t1", "builder");
  turn(b1, {
    model: "m1",
    costUsd: 1,
    inputTokens: 100,
    cachedTokens: 50,
    outputTokens: 10,
    durationMs: 1000,
    contextTokens: 20000,
    contextWindow: 1000000,
    peakRssBytes: 500,
    cpuSeconds: 2,
  });
  at("2026-12-09T11:30:00.000Z");
  const r1 = tell("t1", "reviewer");
  turn(
    r1,
    {
      model: "m2",
      costUsd: 0.5,
      inputTokens: 200,
      cachedTokens: 0,
      outputTokens: 20,
      durationMs: 3000,
      contextTokens: 41000,
      contextWindow: 1000000,
    },
    [
      { model: "m1", outcome: "failed", reason: "rate_limit" },
      { model: "m2", outcome: "ok" },
    ],
  );
  at("2026-12-09T11:45:00.000Z");
  die(tell("t1", "reviewer"), "model gave up");
  at("2026-12-09T11:50:00.000Z");
  turn(tell("t2", "builder"), {
    model: "m1",
    costUsd: 0.25,
    inputTokens: 10,
    cachedTokens: 0,
    outputTokens: 5,
    durationMs: 2000,
    contextTokens: 9000,
    contextWindow: 1000000,
    peakRssBytes: 900,
    cpuSeconds: 1,
  });
}

describe("metrics rollup by agent", () => {
  beforeEach(fixture);

  it("sums turns, failures, attempts, fallbacks, tokens and cost per agent", () => {
    const r = rollup({ by: "agent" });
    expect(r.rows.map((x) => x.key).sort()).toEqual(["builder", "reviewer"]);
    expect(row(r, "builder")).toMatchObject({
      turns: 2,
      agents: 1,
      failedTurns: 0,
      fallbacks: 0,
      costUsd: 1.25,
      tokens: { in: 110, cached: 50, out: 15 },
      peakRssBytes: 900,
      cpuSeconds: 3,
      models: ["m1"],
    });
    // A call with no chain counts as one attempt; a turn with no steps as none.
    expect(row(r, "builder").attempts).toBe(2);
    expect(row(r, "reviewer")).toMatchObject({
      // One committed turn plus one that died.
      turns: 2,
      failedTurns: 1,
      fallbacks: 1,
      costUsd: 0.5,
      models: ["m2"],
    });
  });

  it("counts every chain candidate, and the dead delivery's tries, as attempts", () => {
    const r = rollup({ by: "agent" });
    // 2 chain candidates, plus the message that was claimed once and failed.
    expect(row(r, "reviewer").attempts).toBe(3);
  });

  it("takes the context from the agent's last turn", () => {
    const r = rollup({ by: "agent" });
    expect(row(r, "builder").context).toEqual({ used: 9000, window: 1000000 });
    expect(row(r, "reviewer").context).toEqual({
      used: 41000,
      window: 1000000,
    });
  });

  it("leaves memory and CPU out for agents that report none", () => {
    const reviewer = row(rollup({ by: "agent" }), "reviewer");
    expect("peakRssBytes" in reviewer).toBe(false);
    expect("cpuSeconds" in reviewer).toBe(false);
  });

  it("gives the summary the totals of the same turns", () => {
    const { summary } = rollup({ by: "agent" });
    expect(summary).toMatchObject({
      costUsd: 1.75,
      turns: 4,
      agents: 2,
      failedTurns: 1,
      attempts: 5,
      fallbacks: 1,
      tokens: { in: 310, cached: 50, out: 35 },
      peakRssBytes: 900,
      cpuSeconds: 3,
    });
  });
});

describe("metrics percentiles", () => {
  it("uses the nearest rank over committed turns' durations", () => {
    at("2026-12-09T10:00:00.000Z");
    for (let i = 1; i <= 10; i++) {
      turn(tell("t1", "builder"), { durationMs: i * 100 }, null);
    }
    const { summary } = rollup({ by: "agent" });
    expect(summary.durationMs).toEqual({ p50: 500, p95: 1000 });
  });

  it("is zero for a single turn's p50 and p95 alike, and for none", () => {
    at("2026-12-09T10:00:00.000Z");
    turn(tell("t1", "builder"), { durationMs: 700 }, null);
    expect(rollup({ by: "agent" }).summary.durationMs).toEqual({
      p50: 700,
      p95: 700,
    });
    expect(
      rollup({ by: "agent", scope: "agent:ghost" }).summary.durationMs,
    ).toEqual({ p50: 0, p95: 0 });
  });
});

describe("metrics fallbacks", () => {
  it("counts an ok attempt after the first, not a first-try success or a failure", () => {
    at("2026-12-09T10:00:00.000Z");
    turn(tell("t1", "a"), {}, [{ model: "m1", outcome: "ok" }]);
    turn(tell("t1", "a"), {}, [
      { model: "m1", outcome: "skipped", reason: "cooling" },
      { model: "m2", outcome: "failed" },
      { model: "m3", outcome: "ok" },
    ]);
    turn(tell("t1", "a"), {}, [
      { model: "m1", outcome: "failed" },
      { model: "m2", outcome: "failed" },
    ]);
    const { summary } = rollup({ by: "agent" });
    expect(summary.fallbacks).toBe(1);
    expect(summary.attempts).toBe(6);
  });
});

describe("metrics since", () => {
  beforeEach(fixture);

  it("keeps only turns and failures at or after the time", () => {
    const r = rollup({ by: "agent", since: "2026-12-09T11:00:00.000Z" });
    expect(r.summary).toMatchObject({
      turns: 3,
      failedTurns: 1,
      costUsd: 0.75,
    });
    expect(row(r, "builder")).toMatchObject({ turns: 1, costUsd: 0.25 });
  });

  it("is empty, not an error, after the last turn", () => {
    const r = rollup({ by: "agent", since: "2026-12-10T00:00:00.000Z" });
    expect(r.rows).toEqual([]);
    expect(r.summary).toMatchObject({
      costUsd: 0,
      turns: 0,
      agents: 0,
      failedTurns: 0,
      attempts: 0,
      fallbacks: 0,
      tokens: { in: 0, cached: 0, out: 0 },
      durationMs: { p50: 0, p95: 0 },
    });
  });
});

describe("metrics scope", () => {
  beforeEach(fixture);

  it("limits to one thread", () => {
    const r = rollup({ by: "agent", scope: "thread:t2" });
    expect(r.rows.map((x) => x.key)).toEqual(["builder"]);
    expect(r.summary.costUsd).toBe(0.25);
  });

  it("limits to one agent", () => {
    const r = rollup({ by: "thread", scope: "agent:builder" });
    expect(r.rows.map((x) => x.key).sort()).toEqual(["t1", "t2"]);
    expect(r.summary).toMatchObject({ turns: 2, costUsd: 1.25 });
  });

  it("limits to a task's thread", () => {
    const task = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "Survey",
    });
    turn(tell(task.thread, "researcher"), { costUsd: 0.4 });
    const r = rollup({ by: "agent", scope: `task:${task.id}` });
    expect(r.rows.map((x) => x.key)).toEqual(["researcher"]);
    expect(r.summary.turns).toBe(1);
  });
});

describe("metrics by thread, task and model", () => {
  it("rolls up per thread with the thread list's cost", () => {
    fixture();
    const r = rollup({ by: "thread" });
    for (const t of store.threads()) {
      expect(row(r, t.id).costUsd).toBeCloseTo(t.costUsd ?? 0, 10);
    }
    expect(row(r, "t1")).toMatchObject({ turns: 3, agents: 2 });
  });

  it("uses the task's cost when it is larger than its turns, never both", () => {
    at("2026-12-09T10:00:00.000Z");
    const task = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "Survey",
      budgetUsd: 2,
    });
    turn(tell(task.thread, "researcher"), { costUsd: 0.25 });
    store.tasks.addCost(task.id, 0.4);
    const byTask = rollup({ by: "task" });
    expect(byTask.rows).toHaveLength(1);
    expect(row(byTask, task.id)).toMatchObject({
      costUsd: 0.4,
      budgetUsd: 2,
      turns: 1,
    });
    expect(byTask.summary).toMatchObject({ costUsd: 0.4, budgetUsd: 2 });
    expect(store.threads().find((t) => t.id === task.thread)?.costUsd).toBe(
      0.4,
    );
  });

  it("keeps the turns' sum when the task's cost is smaller", () => {
    at("2026-12-09T10:00:00.000Z");
    const task = store.tasks.create({
      agent: "researcher",
      requestedBy: "human",
      input: "Survey",
    });
    turn(tell(task.thread, "researcher"), { costUsd: 0.5 });
    store.tasks.addCost(task.id, 0.1);
    expect(rollup({ by: "task" }).summary.costUsd).toBe(0.5);
  });

  it("leaves threads that belong to no task out of the task rows", () => {
    fixture();
    expect(rollup({ by: "task" }).rows).toEqual([]);
  });

  it("groups by the model that answered", () => {
    fixture();
    const r = rollup({ by: "model" });
    expect(r.rows.map((x) => x.key).sort()).toEqual(["m1", "m2"]);
    expect(row(r, "m1")).toMatchObject({ turns: 2, costUsd: 1.25 });
  });
});

describe("GET /api/metrics", () => {
  let root: string;
  let app: Hono;

  const get = async (query: string) => {
    const res = await app.request(`http://127.0.0.1:7777/api/metrics${query}`, {
      headers: { authorization: "Bearer test-token" },
    });
    return { status: res.status, body: (await res.json()) as never };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "metrics-route-"));
    const agentsDir = join(root, "agents");
    for (const [id, model] of [
      ["builder", "fast > slow"],
      ["reviewer", "m2"],
    ]) {
      mkdirSync(join(agentsDir, id as string), { recursive: true });
      writeFileSync(
        join(agentsDir, id as string, "agent.md"),
        `---\nmodel: ${model}\n---\nPrompt.\n`,
      );
    }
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

  it("answers { summary, rows } and defaults to by=agent over all", async () => {
    const { status, body } = await get("");
    expect(status).toBe(200);
    const r = body as MetricsResult;
    expect(r.summary.turns).toBe(4);
    expect(r.rows.map((x) => x.key).sort()).toEqual(["builder", "reviewer"]);
  });

  it("names each agent's configured model or chain as written", async () => {
    const r = (await get("?by=agent")).body as MetricsResult;
    expect(row(r, "builder").configured).toBe("fast > slow");
    expect(row(r, "reviewer").configured).toBe("m2");
  });

  it("filters by a relative range from now", async () => {
    at("2026-12-09T12:00:00.000Z");
    const r = (await get("?by=agent&since=1h")).body as MetricsResult;
    expect(r.summary.turns).toBe(3);
    expect(row(r, "reviewer").failedTurns).toBe(1);
  });

  it("filters by an ISO time and a scope", async () => {
    const r = (
      await get("?by=thread&scope=thread:t1&since=2026-12-09T11:00:00.000Z")
    ).body as MetricsResult;
    expect(r.rows.map((x) => x.key)).toEqual(["t1"]);
    expect(r.summary.turns).toBe(2);
  });

  it("answers 400 for a bad by, scope or since", async () => {
    expect((await get("?by=colour")).status).toBe(400);
    expect((await get("?scope=planet:x")).status).toBe(400);
    expect((await get("?since=yesterday")).status).toBe(400);
  });
});

describe("resolveSince", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");

  it("turns a relative range into an ISO time before now", () => {
    expect(resolveSince("1h", now)).toBe("2026-12-09T11:00:00.000Z");
    expect(resolveSince("24h", now)).toBe("2026-12-08T12:00:00.000Z");
    expect(resolveSince("7d", now)).toBe("2026-12-02T12:00:00.000Z");
    expect(resolveSince("30d", now)).toBe("2026-11-09T12:00:00.000Z");
  });

  it("passes an ISO time through, and no range to none", () => {
    expect(resolveSince("2026-12-01T00:00:00.000Z", now)).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(resolveSince(undefined, now)).toBeUndefined();
  });

  it("rejects anything else", () => {
    expect(resolveSince("yesterday", now)).toBeNull();
    expect(resolveSince("2h", now)).toBeNull();
  });
});
