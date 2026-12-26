import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Where focus goes after a decision in the Needs you drawer, against the demo
// seed (one pending question, one pending approval): a second Enter must not
// answer the next card.

const SHOTS = "data/browser";
const PORT = 17798;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let url: string;
let server: ChildProcess;
let browser: Browser;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-needs-you-"));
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
      "--memory",
      join(root, "memory"),
    ],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 100 && !existsSync(urlFile); i++) await wait(100);
  url = readFileSync(urlFile, "utf8").trim();
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("Needs you focus after a decision", () => {
  it("lands on a heading, so a second Enter answers nothing", async () => {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    page.setDefaultTimeout(10_000);
    await page.goto(url);
    await page.locator(".thread-item").first().waitFor();
    await page.locator("button.needs-pill").first().click();
    const drawer = page.getByRole("dialog", { name: "Needs you" });
    const approval = drawer.locator(".card.approval");
    await approval.getByRole("button", { name: "Approve" }).focus();
    await page.keyboard.press("Enter");
    await approval.waitFor({ state: "detached" });
    await page.screenshot({ path: `${SHOTS}/u4-1-after-enter.png` });
    expect(await page.evaluate("document.activeElement.tagName")).toBe("H4");

    await page.keyboard.press("Enter");
    await wait(1500);
    const res = await page.request.get(new URL("/api/questions", url).href);
    expect(res.ok()).toBe(true);
    const pending = (await res.json()) as { status: string }[];
    expect(pending.map((q) => q.status)).toContain("pending");
  }, 60_000);
});
