import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { parseCpuTime, readProcess } from "../src/adapters/headless/sample.ts";
import { throttle } from "../src/adapters/headless/throttle.ts";
import { MetricsTracker } from "../src/core/domain/metrics.ts";
import { loadModelsConfig } from "../src/main/models-config.ts";

describe("MetricsTracker (ADR 0053)", () => {
  it("counts a reply once, sets context from main replies, and lets the end replace the sums", () => {
    const t = new MetricsTracker(Date.now, 1000);
    const u = { input: 2, cacheRead: 100, cacheWrite: 10, output: 5 };
    t.reply("m1", u, true);
    t.reply("m1", u, true); // the same reply on a second line
    t.reply("s1", { input: 1, cacheRead: 0, cacheWrite: 0, output: 3 }, false);
    expect(t.snapshot()).toMatchObject({
      contextTokens: 112,
      contextWindow: 1000,
      inputTokens: 3,
      cachedTokens: 110,
      outputTokens: 8,
    });
    t.sample(5_000_000, 1.5);
    t.sample(4_000_000, 2);
    t.end({ input: 9, cached: 200, output: 20, costUsd: 0.5, durationMs: 42 });
    expect(t.snapshot()).toEqual({
      contextTokens: 112,
      contextWindow: 1000,
      inputTokens: 9,
      cachedTokens: 200,
      outputTokens: 20,
      costUsd: 0.5,
      durationMs: 42,
      peakRssBytes: 5_000_000,
      rssBytes: 4_000_000,
      cpuSeconds: 2,
    });
  });
});

describe("throttle", () => {
  it("runs at most once per interval and flushes what waits", async () => {
    let n = 0;
    const t = throttle(() => n++, 50);
    t.call();
    t.call();
    t.call();
    expect(n).toBe(1);
    t.flush();
    expect(n).toBe(2);
    t.call();
    await sleep(70);
    expect(n).toBe(3);
    t.flush();
    expect(n).toBe(3); // nothing waiting
  });
});

describe("process sampling", () => {
  it.each([
    ["00:03", 3],
    ["01:02", 62],
    ["1:00:00", 3600],
    ["2-03:00:01", 2 * 86400 + 3 * 3600 + 1],
  ])("reads ps time %s", (s, n) => expect(parseCpuTime(s)).toBe(n));

  it("reads this process, and null for one that does not exist", async () => {
    const me = await readProcess(process.pid);
    expect(me?.rssBytes).toBeGreaterThan(0);
    expect(await readProcess(2 ** 22 + 12345)).toBeNull();
  });
});

describe("models config context", () => {
  it("rejects a context that is not a positive integer", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const path = join(mkdtempSync(join(tmpdir(), "models-")), "m.json");
    writeFileSync(
      path,
      JSON.stringify({ a: { provider: "ollama", model: "x", context: -1 } }),
    );
    expect(() => loadModelsConfig(path)).toThrow(
      /"a.context" must be a positive integer/,
    );
    writeFileSync(
      path,
      JSON.stringify({ a: { provider: "ollama", model: "x", context: 32768 } }),
    );
    expect(loadModelsConfig(path).models.a?.context).toBe(32768);
  });
});

describe("procCpuSeconds", () => {
  it("adds utime and stime after a command name with spaces", async () => {
    const { procCpuSeconds } = await import(
      "../src/adapters/headless/sample.ts"
    );
    const fields = Array.from({ length: 20 }, (_, i) => String(i));
    fields[11] = "150"; // utime
    fields[12] = "25"; // stime
    expect(procCpuSeconds(`42 (my cmd) ${fields.join(" ")}`)).toBe(1.75);
    expect(procCpuSeconds("garbage")).toBeUndefined();
  });
});
