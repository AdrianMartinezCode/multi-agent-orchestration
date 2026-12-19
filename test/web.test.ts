import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";
const COOKIE = { cookie: "token=t" };
const INDEX =
  '<!doctype html><script type="module" crossorigin src="/assets/index-abc.js"></script>';

let root: string;
let store: SqliteStore;
let app: Hono;

const appWith = (webDir: string) =>
  createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: root,
    token: "t",
    port: 7777,
    webDir,
    ...prolog(root),
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "web-test-"));
  store = new SqliteStore(join(root, "agents.db"));
  const web = join(root, "web");
  mkdirSync(join(web, "assets"), { recursive: true });
  writeFileSync(join(web, "index.html"), INDEX);
  writeFileSync(join(web, "assets", "index-abc.js"), "console.log(1)");
  writeFileSync(join(web, "assets", "index-abc.css"), "body{}");
  app = appWith(web);
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the built page", () => {
  it("is served at / under a CSP that allows only same-origin code", async () => {
    const res = await app.request(`${BASE}/`, { headers: COOKIE });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(INDEX);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/unsafe-(inline|eval)/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves hashed assets with their type and long caching", async () => {
    const js = await app.request(`${BASE}/assets/index-abc.js`, {
      headers: COOKIE,
    });
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(js.headers.get("cache-control")).toContain("immutable");
    expect(await js.text()).toBe("console.log(1)");
    const css = await app.request(`${BASE}/assets/index-abc.css`, {
      headers: COOKIE,
    });
    expect(css.headers.get("content-type")).toContain("text/css");
  });

  it("answers 404 for missing assets, unknown types and path tricks", async () => {
    for (const path of [
      "/assets/nope.js",
      "/assets/x.exe",
      "/assets/..%2Findex.html",
    ]) {
      expect(
        (await app.request(`${BASE}${path}`, { headers: COOKIE })).status,
      ).toBe(404);
    }
  });

  it("needs the token and a local Host like every other route", async () => {
    expect((await app.request(`${BASE}/`)).status).toBe(401);
    expect((await app.request(`${BASE}/assets/index-abc.js`)).status).toBe(401);
    const evil = await app.request("http://evil.example:7777/", {
      headers: COOKIE,
    });
    expect(evil.status).toBe(403);
  });

  it("serves index.html under the same CSP for the page's own routes", async () => {
    for (const path of [
      "/threads/t-demo-plan",
      "/tasks/abc",
      "/agents/lead",
      "/db/tasks",
      "/workflows/dev-change",
      "/plugins",
      "/plugins/faulty",
      "/threads",
      "/tasks",
      "/workflows",
      "/agents",
      "/metrics",
      "/evals",
      "/evals/table",
      "/teams/dev",
      "/db",
      "/gate",
      "/gate/decisions",
      "/gate/decisions/12",
      "/gate/rules/agent%3Abuilder",
    ]) {
      const res = await app.request(`${BASE}${path}`, { headers: COOKIE });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toContain("text/html");
      expect(await res.text(), path).toBe(INDEX);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, path).toContain("default-src 'none'");
      expect(csp, path).toContain("script-src 'self'");
      expect(csp, path).not.toMatch(/unsafe-(inline|eval)/);
    }
  });

  it("serves index.html at /memory, with and without a query", async () => {
    for (const path of ["/memory", "/memory?project=my-app"]) {
      const res = await app.request(`${BASE}${path}`, { headers: COOKIE });
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toBe(INDEX);
    }
  });

  it("does not serve index.html for API or missing asset paths", async () => {
    for (const path of ["/api/nope", "/assets/missing.js"]) {
      const res = await app.request(`${BASE}${path}`, { headers: COOKIE });
      expect(await res.text(), path).not.toBe(INDEX);
    }
  });

  it("still needs the token for the page's own routes", async () => {
    expect((await app.request(`${BASE}/threads/x`)).status).toBe(401);
  });

  it("says how to build when the page is missing", async () => {
    const res = await appWith(join(root, "none")).request(`${BASE}/`, {
      headers: COOKIE,
    });
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("pnpm build:web");
  });
});
