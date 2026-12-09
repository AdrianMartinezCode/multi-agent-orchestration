// The typed client for GET /api/metrics (redesign step 11).
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api.ts";
import type { MetricsResult } from "../src/wire.ts";

const empty: MetricsResult = {
  summary: {
    costUsd: 0,
    turns: 0,
    agents: 0,
    failedTurns: 0,
    attempts: 0,
    fallbacks: 0,
    tokens: { in: 0, cached: 0, out: 0 },
    durationMs: { p50: 0, p95: 0 },
  },
  rows: [],
};

const stub = () => {
  const fetchMock = vi.fn(
    async (_path: string, _init?: RequestInit) =>
      new Response(JSON.stringify(empty), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe("api.metrics", () => {
  it("asks for the roll-up by key, scope and range", async () => {
    const fetchMock = stub();
    const result = await api.metrics({
      by: "thread",
      scope: "agent:builder",
      since: "7d",
    });
    expect(result).toEqual(empty);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/metrics?by=thread&scope=agent%3Abuilder&since=7d",
    );
  });

  it("leaves scope and since out when not given", async () => {
    const fetchMock = stub();
    await api.metrics({ by: "agent" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/metrics?by=agent");
  });

  it("asks for the series, failures and budgets with a bucket", async () => {
    const fetchMock = stub();
    await api.metrics({ by: "agent", since: "24h", bucket: "30m" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/metrics?by=agent&since=24h&bucket=30m",
    );
  });
});

describe("api.metricsTurns", () => {
  it("asks for an agent's or thread's turns", async () => {
    const fetchMock = stub();
    await api.metricsTurns({
      agent: "reviewer",
      thread: "t 1",
      since: "7d",
      limit: 20,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/metrics/turns?agent=reviewer&thread=t+1&since=7d&limit=20",
    );
  });

  it("leaves everything out when nothing is given", async () => {
    const fetchMock = stub();
    await api.metricsTurns({});
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/metrics/turns");
  });
});
