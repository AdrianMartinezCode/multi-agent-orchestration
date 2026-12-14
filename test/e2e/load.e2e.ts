import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The page renders each piece from REST as it arrives: a stalled live stream
// or a slow log must not hold back the counts, and nothing reads as empty
// before its data is there.

const PORT = 17801;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let server: ChildProcess;
let browser: Browser;
let page: Page;
let url: string;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "e2e-load-"));
  const db = join(root, "agents.db");
  const urlFile = join(root, "url");
  execFileSync(TSX, ["scripts/seed-demo.ts", db]);
  server = spawn(
    TSX,
    [
      "src/cli.ts",
      "serve",
      "--port",
      String(PORT),
      "--db",
      db,
      "--url-file",
      urlFile,
    ],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 100 && !existsSync(urlFile); i++) await wait(100);
  url = readFileSync(urlFile, "utf8").trim();
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  // The live stream connects after 15 s and the log answers after 4 s.
  await page.route("**/api/events", async (route) => {
    await wait(15_000);
    await route.continue().catch(() => {});
  });
  await page.route(/\/api\/log\?/, async (route) => {
    await wait(4000);
    await route.continue().catch(() => {});
  });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("loading the page", () => {
  it("shows counts and 'Loading…' at once, then the thread", async () => {
    // The startup URL signs the browser in with a cookie; then deep-link.
    await page.request.get(url);
    const started = Date.now();
    await page.goto(`${new URL(url).origin}/threads/t-demo-plan`);
    const nav = page.getByRole("navigation", { name: "Sections" });
    await nav.getByText(/^\d+ open$/).waitFor({ timeout: 3000 });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(await nav.getByText(/^0$/).count()).toBe(0);
    expect(await page.getByText("Nothing here yet.").count()).toBe(0);
    await page
      .locator(".transcript .bubble")
      .first()
      .waitFor({ timeout: 8000 });
  });
});
