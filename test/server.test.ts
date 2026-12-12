import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { listenLocal } from "../src/adapters/http/start.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { LogRow } from "../src/ports/store/store.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "test-token";
const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;
const auth = { authorization: `Bearer ${TOKEN}` };

let root: string;
let store: SqliteStore;
let app: Hono;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "server-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  const agentsDir = join(root, "agents");
  for (const [id, frontmatter] of [
    ["planner", "name: Planner\nmodel: default\ncan_message: [writer]"],
    ["writer", "model: default\ncan_message: [planner]"],
    ["broken", "can_message: [planner]"],
  ] as const) {
    mkdirSync(join(agentsDir, id), { recursive: true });
    writeFileSync(
      join(agentsDir, id, "agent.md"),
      `---\n${frontmatter}\n---\nPrompt.\n`,
    );
  }
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: PORT,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = auth) =>
  app.request(`${BASE}${path}`, { headers });

const post = (body: unknown, headers: Record<string, string> = auth) =>
  app.request(`${BASE}/api/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("access", () => {
  it("rejects a request without a token or with a wrong one", async () => {
    expect((await get("/api/agents", {})).status).toBe(401);
    expect(
      (await get("/api/agents", { authorization: "Bearer nope" })).status,
    ).toBe(401);
    expect((await get("/api/agents", { cookie: "token=nope" })).status).toBe(
      401,
    );
  });

  it("rejects a foreign Host, even with the token", async () => {
    const res = await app.request(`http://evil.example:${PORT}/api/agents`, {
      headers: auth,
    });
    expect(res.status).toBe(403);
    expect(
      (await app.request(`http://127.0.0.1:9999/api/agents`, { headers: auth }))
        .status,
    ).toBe(403);
  });

  it("rejects a foreign Origin, even with the token", async () => {
    expect(
      (await get("/api/agents", { ...auth, origin: "http://evil.example" }))
        .status,
    ).toBe(403);
    expect(
      (
        await get("/api/agents", {
          ...auth,
          origin: `http://localhost:${PORT}`,
        })
      ).status,
    ).toBe(200);
  });

  it("accepts localhost as well as 127.0.0.1", async () => {
    const res = await app.request(`http://localhost:${PORT}/api/agents`, {
      headers: auth,
    });
    expect(res.status).toBe(200);
  });

  it("trades the URL token for an HttpOnly SameSite=Strict cookie", async () => {
    const res = await get(`/?token=${TOKEN}`, {});
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^token=test-token;/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");

    expect(
      (await get("/api/agents", { cookie: `token=${TOKEN}` })).status,
    ).toBe(200);
    expect((await get("/?token=nope", {})).status).toBe(401);
  });

  it("with noAuth, lets local reads and same-origin writes in without a token", async () => {
    const open = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: join(root, "agents"),
      token: TOKEN,
      port: PORT,
      noAuth: true,
      ...prolog(join(root, "agents")),
    });
    const req = (path: string, init: RequestInit = {}) =>
      open.request(`${BASE}${path}`, init);
    const write = (headers: Record<string, string>) =>
      req("/api/messages", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ to: "planner", body: "hi" }),
      });

    expect((await req("/api/agents")).status).toBe(200);
    expect((await write({ origin: BASE })).status).toBe(201);
    // A write with no Origin is not from the page: it still needs the token.
    expect((await write({})).status).toBe(401);
    expect((await write(auth)).status).toBe(201);
    // Host and Origin checks still hold.
    expect((await write({ origin: "http://evil.example" })).status).toBe(403);
    expect(
      (await open.request(`http://evil.example:${PORT}/api/agents`)).status,
    ).toBe(403);
  });

  it("sends no CORS headers", async () => {
    const res = await get("/api/agents");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("api", () => {
  it("lists agents with queued counts and reports a broken one without failing", async () => {
    await post({ to: "writer", body: "hi" });
    const agents = await (await get("/api/agents")).json();
    expect(agents).toEqual([
      {
        id: "broken",
        error: expect.stringContaining("model"),
        state: "idle",
        running: 0,
        pending: 0,
        queued: 0,
      },
      {
        id: "planner",
        name: "Planner",
        route: "provider",
        model: "default",
        canMessage: ["writer"],
        reaches: ["writer"],
        acceptsTasksFrom: [],
        handsTasksTo: [],
        state: "idle",
        running: 0,
        pending: 0,
        queued: 0,
      },
      {
        id: "writer",
        name: "writer",
        route: "provider",
        model: "default",
        canMessage: ["planner"],
        reaches: ["planner"],
        acceptsTasksFrom: [],
        handsTasksTo: [],
        state: "idle",
        running: 0,
        pending: 0,
        queued: 1,
      },
    ]);
  });

  it("posts a message as the human and shows it in the log", async () => {
    const res = await post({
      to: "planner",
      body: "write a haiku",
      thread: "t1",
    });
    expect(res.status).toBe(201);
    const { id, thread } = (await res.json()) as { id: string; thread: string };
    expect(thread).toBe("t1");

    const rows = (await (await get("/api/log?thread=t1")).json()) as LogRow[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "message",
      message: {
        id,
        from: "human",
        to: "planner",
        body: "write a haiku",
        status: "queued",
      },
    });
  });

  it("starts a new thread when none is given", async () => {
    const { thread } = (await (
      await post({ to: "planner", body: "hi" })
    ).json()) as {
      thread: string;
    };
    expect(thread).toMatch(/^t-[0-9a-f]{8}$/);
  });

  it("returns 404 for an unknown agent and 400 for a bad body", async () => {
    expect((await post({ to: "ghost", body: "hi" })).status).toBe(404);
    expect((await post({ to: "../planner", body: "hi" })).status).toBe(404);
    expect((await post({ to: "planner" })).status).toBe(400);
    expect((await post({ to: "planner", body: "  " })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect((await get("/api/log?limit=0")).status).toBe(400);
    expect(store.log()).toEqual([]);
  });

  it("returns 404 naming the team for a post to an unknown team (ADR 0096)", async () => {
    const res = await post({ to: "team:nope", body: "hi" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "unknown team 'nope'" });
    expect(store.log()).toEqual([]);
  });

  it("refuses a post without the token", async () => {
    expect((await post({ to: "planner", body: "hi" }, {})).status).toBe(401);
    expect(store.log()).toEqual([]);
  });
});

describe("listenLocal", () => {
  it("serves on 127.0.0.1 over a real socket", async () => {
    const port = 7000 + Math.floor(Math.random() * 1000);
    const real = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: join(root, "agents"),
      token: TOKEN,
      port,
      ...prolog(join(root, "agents")),
    });
    const server = await listenLocal(real, port);
    try {
      const ok = await fetch(`http://127.0.0.1:${port}/api/agents`, {
        headers: auth,
      });
      expect(ok.status).toBe(200);
      const noToken = await fetch(`http://127.0.0.1:${port}/api/agents`);
      expect(noToken.status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it("closes while a client holds the live event stream open (restart, ADR 0091)", async () => {
    const port = 7000 + Math.floor(Math.random() * 1000);
    const real = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir: join(root, "agents"),
      token: TOKEN,
      port,
      ...prolog(join(root, "agents")),
    });
    const server = await listenLocal(real, port);
    // The page's SSE stream: it never ends on its own.
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
      headers: auth,
    });
    expect(res.status).toBe(200);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read(); // ": connected"
    const closed = server.close().then(() => "closed");
    const late = new Promise((r) => setTimeout(() => r("hung"), 2000));
    expect(await Promise.race([closed, late])).toBe("closed");
    // The client sees the connection drop (and reconnects) rather than hang.
    const ended = (async () => {
      for (;;) if ((await reader.read()).done) return "ended";
    })().catch(() => "ended");
    expect(await ended).toBe("ended");
  });
});
