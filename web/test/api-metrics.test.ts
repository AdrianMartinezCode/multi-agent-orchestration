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
});
