import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { slowRequests } from "../src/adapters/http/slow-request.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("slow request warning", () => {
  let lines: string[];
  let app: Hono;
  beforeEach(() => {
    lines = [];
    app = new Hono();
    app.use("*", slowRequests({ warn: (l) => lines.push(l), thresholdMs: 30 }));
    app.get("/slow", async (c) => {
      await sleep(60);
      return c.json({ ok: true });
    });
    app.get("/fast", (c) => c.json({ ok: true }));
    app.get("/sse", async () => {
      await sleep(60);
      return new Response("data: x\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    });
    app.get("/external/notices", async (c) => {
      await sleep(60);
      return c.json({});
    });
    app.post("/mcp/external", async (c) => {
      await sleep(60);
      return c.json({});
    });
  });

  it("logs one line with method, path without query, ms and bytes", async () => {
    await app.request("/slow?x=1");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^slow request: GET \/slow \d+ ms( \d+ (KB|MB))?$/,
    );
    expect(Number(lines[0]?.match(/ (\d+) ms/)?.[1])).toBeGreaterThanOrEqual(
      30,
    );
  });

  it("logs bytes in MB when the content length is known", async () => {
    app.get("/big", async () => {
      await sleep(60);
      return new Response("x", {
        headers: { "content-length": String(370 * 1024 * 1024) },
      });
    });
    await app.request("/big");
    expect(lines[0]).toMatch(/^slow request: GET \/big \d+ ms 370 MB$/);
  });

  it("logs nothing for a fast request", async () => {
    await app.request("/fast");
    expect(lines).toEqual([]);
  });

  it("logs nothing for an event stream", async () => {
    await app.request("/sse");
    expect(lines).toEqual([]);
  });

  it("logs nothing for the notice wait and the external MCP wait", async () => {
    await app.request("/external/notices?session=a&wait=5");
    await app.request("/mcp/external", { method: "POST" });
    expect(lines).toEqual([]);
  });

  it("defaults to stderr", async () => {
    const written: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((s: string) => {
      written.push(String(s));
      return true;
    }) as typeof process.stderr.write;
    try {
      const a = new Hono();
      a.use("*", slowRequests({ thresholdMs: 10 }));
      a.get("/slow", async (c) => {
        await sleep(30);
        return c.json({});
      });
      await a.request("/slow");
    } finally {
      process.stderr.write = real;
    }
    expect(written.join("")).toMatch(/^slow request: GET \/slow \d+ ms\n$/);
  });
});

describe("createApp wiring", () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness();
    h.setup({ planner: [], writer: [[text("Drafted.")]] });
  });
  afterEach(() => h.cleanup());

  it("warns through deps.warn over deps.slowRequestMs", async () => {
    const agentsDir = join(h.root, "agents");
    const lines: string[] = [];
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir,
      token: "page-token",
      port: 7777,
      noAuth: true,
      warn: (l) => lines.push(l),
      slowRequestMs: 0,
      ...prolog(agentsDir),
    });
    await app.request("/api/agents");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^slow request: GET \/api\/agents \d+ ms/);
  });
});
