import { describe, expect, it } from "vitest";
import { classify, retryAfterMs } from "../src/core/domain/models/errors.ts";
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  Health,
} from "../src/core/domain/models/health.ts";

const httpError = (status: number, message = "err", headers = {}) =>
  Object.assign(new Error(message), { status, headers });

describe("classify", () => {
  it("follows the table in ADR 0062", () => {
    const row = (e: unknown) => {
      const c = classify(e, Date.now());
      return [c.cls, c.action, c.cooldown];
    };
    expect(row(httpError(429))).toEqual(["rate_limited", "next", "backoff"]);
    expect(row(httpError(402))).toEqual(["out_of_credits", "next", 3_600_000]);
    expect(row(httpError(401))).toEqual(["auth", "next", 3_600_000]);
    expect(row(httpError(403))).toEqual(["auth", "next", 3_600_000]);
    expect(row(httpError(404))).toEqual(["model_not_found", "next", 3_600_000]);
    expect(row(httpError(413))).toEqual(["context_too_large", "next", null]);
    expect(
      row(httpError(400, "maximum context length is 8192 tokens")),
    ).toEqual(["context_too_large", "next", null]);
    expect(row(httpError(400, "messages[0].role is invalid"))).toEqual([
      "bad_request",
      "stop",
      null,
    ]);
    expect(row(httpError(422))).toEqual(["bad_request", "stop", null]);
    expect(row(httpError(503))).toEqual(["upstream", "next", "backoff"]);
    expect(row(httpError(408))).toEqual(["upstream", "next", "backoff"]);
    expect(row(new Error("fetch failed"))).toEqual([
      "upstream",
      "next",
      "backoff",
    ]);
    expect(row(Object.assign(new Error("x"), { name: "AbortError" }))).toEqual([
      "aborted",
      "stop",
      null,
    ]);
  });

  it("uses Retry-After for a 429's cooldown", () => {
    const c = classify(
      httpError(429, "slow down", { "retry-after": "7" }),
      Date.now(),
    );
    expect(c.cooldown).toBe(7000);
  });
});

describe("retryAfterMs", () => {
  const now = Date.parse("2026-12-03T10:00:00Z");
  it("reads seconds, an HTTP date, retry-after-ms and a Headers object", () => {
    expect(retryAfterMs(httpError(429, "", { "retry-after": "30" }), now)).toBe(
      30_000,
    );
    expect(
      retryAfterMs(
        httpError(429, "", { "retry-after": "Thu, 03 Dec 2026 10:01:00 GMT" }),
        now,
      ),
    ).toBe(60_000);
    expect(
      retryAfterMs(httpError(429, "", { "retry-after-ms": "250" }), now),
    ).toBe(250);
    const headers = new Headers({ "retry-after": "2" });
    expect(retryAfterMs(httpError(429, "", headers), now)).toBe(2000);
  });

  it("caps at a day and ignores garbage", () => {
    expect(
      retryAfterMs(httpError(429, "", { "retry-after": "999999" }), now),
    ).toBe(86_400_000);
    expect(
      retryAfterMs(httpError(429, "", { "retry-after": "soon" }), now),
    ).toBe(undefined);
    expect(retryAfterMs(httpError(429), now)).toBe(undefined);
  });
});

describe("Health", () => {
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  };

  it("backs off 30 s × 2^(n−1), capped, and a success resets it", () => {
    const c = clock();
    const h = new Health(c.now);
    const fail = () => h.failed("m", classify(httpError(503), c.now()));
    fail();
    expect(h.unavailable("m")).toEqual({
      reason: "cooling",
      until: c.now() + BACKOFF_BASE_MS,
    });
    fail();
    expect(h.unavailable("m")?.until).toBe(c.now() + 2 * BACKOFF_BASE_MS);
    for (let i = 0; i < 10; i++) fail();
    expect(h.unavailable("m")?.until).toBe(c.now() + BACKOFF_MAX_MS);
    h.succeeded("m");
    expect(h.unavailable("m")).toBeUndefined();
    fail();
    expect(h.unavailable("m")?.until).toBe(c.now() + BACKOFF_BASE_MS);
  });

  it("uses a fixed cooldown when the error gives one, and none for context errors", () => {
    const c = clock();
    const h = new Health(c.now);
    h.failed(
      "m",
      classify(httpError(429, "", { "retry-after": "5" }), c.now()),
    );
    expect(h.unavailable("m")?.until).toBe(c.now() + 5000);
    c.advance(5001);
    expect(h.unavailable("m")).toBeUndefined();
    h.failed("n", classify(httpError(413), c.now()));
    expect(h.unavailable("n")).toBeUndefined();
  });

  it("holds rpm and rpd over sliding windows", () => {
    const c = clock();
    const h = new Health(c.now, () => ({ rpm: 2, rpd: 3 }));
    h.started("m");
    c.advance(1000);
    h.started("m");
    expect(h.unavailable("m")).toEqual({
      reason: "limit",
      until: c.now() - 1000 + 60_000,
    });
    c.advance(60_000);
    expect(h.unavailable("m")).toBeUndefined();
    h.started("m");
    expect(h.unavailable("m")?.reason).toBe("limit"); // 3 today
    c.advance(24 * 60 * 60_000);
    expect(h.unavailable("m")).toBeUndefined();
  });

  it("snapshots without call times and drops past cooldowns", () => {
    const c = clock();
    const h = new Health(c.now);
    h.started("m");
    h.failed("m", classify(httpError(503, "down"), c.now()));
    expect(h.snapshot().m).toEqual({
      coolUntil: c.now() + BACKOFF_BASE_MS,
      failures: 1,
      lastReason: "upstream",
      lastError: "down",
      callsToday: 1,
    });
    c.advance(BACKOFF_BASE_MS + 1);
    expect(h.snapshot().m?.coolUntil).toBeUndefined();
  });
});
