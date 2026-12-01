import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { PAGE_HTML } from "../src/server/page.ts";
import { SqliteStore } from "../src/store.ts";
import { prolog } from "./prolog.ts";

let root: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "page-test-"));
  store = new SqliteStore(join(root, "agents.db"));
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const script = PAGE_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";

describe("page", () => {
  it("is served at / with the cookie, under a CSP that allows only its own inline code", async () => {
    const app = createApp({
      store,
      agentsDir: root,
      token: "t",
      port: 7777,
      ...prolog(root),
    });
    const res = await app.request("http://127.0.0.1:7777/", {
      headers: { cookie: "token=t" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(PAGE_HTML);

    const csp = res.headers.get("content-security-policy") ?? "";
    const hash = createHash("sha256").update(script).digest("base64");
    expect(csp).toContain(`script-src 'sha256-${hash}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
  });

  it("needs the token like every other route", async () => {
    const app = createApp({
      store,
      agentsDir: root,
      token: "t",
      port: 7777,
      ...prolog(root),
    });
    expect((await app.request("http://127.0.0.1:7777/")).status).toBe(401);
  });

  it("has the needs-you panel and follows the approval events", () => {
    expect(PAGE_HTML).toContain('<section id="needs-you" hidden>');
    expect(PAGE_HTML).toContain('<div id="approvals">');
    expect(script).toContain('"approval_requested", "approval_decided"');
    expect(script).toContain('api("/api/approvals")');
  });

  it("has a script that parses and never writes HTML from strings", () => {
    expect(script.length).toBeGreaterThan(0);
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write/,
    );
    expect(PAGE_HTML).not.toMatch(/<(script|link|img)[^>]+(src|href)=/); // no external requests
  });
});
