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
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The page against the demo database (`pnpm sandbox:demo`) with the repo's real
// teams (ADR 0096). Screenshots go to data/browser/ for a human to look at.

const SHOTS = "data/browser";
const PORT = 17799;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let server: ChildProcess;
let browser: Browser;
let page: Page;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-teams-"));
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
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(readFileSync(urlFile, "utf8").trim());
  await page.locator(".roster-row").first().waitFor();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("teams on the page", () => {
  it("groups the roster by team, lead first, No team last", async () => {
    const roster = page.getByRole("region", { name: "Agents" });
    const headings = await roster
      .getByRole("heading", { level: 3 })
      .allTextContents();
    expect(headings).toEqual([
      "Software development team:dev",
      "Machine learning team:ml",
      "UI quality team:ui",
      "No team",
    ]);
    const dev = roster.getByRole("list", { name: /Software development/ });
    expect(await dev.locator(".name").first().textContent()).toBe("Lead");
    await roster.screenshot({ path: `${SHOTS}/e4-roster.png` });
  });

  it("offers teams above the agents in To", async () => {
    const select = page.locator(".post select");
    const groups = await select
      .locator("optgroup")
      .evaluateAll((els) => els.map((g) => g.getAttribute("label")));
    expect(groups).toEqual([
      "Teams",
      "Software development",
      "Machine learning",
      "UI quality",
      "No team",
    ]);
    await select.selectOption("team:dev");
    await page.getByPlaceholder("Message Software development…").waitFor();
    await page
      .locator(".post")
      .screenshot({ path: `${SHOTS}/e4-to-picker.png` });
  });

  it("shows a message to a team as sent via its lead", async () => {
    await page.locator(".thread-item", { hasText: "team filter" }).click();
    await page.getByText("to Software development via lead").waitFor();
    await page
      .locator("main.thread")
      .screenshot({ path: `${SHOTS}/e4-team-thread.png` });
  });

  it("shows the team chip on a task sent to a team", async () => {
    await page
      .getByRole("navigation", { name: "Views" })
      .getByRole("link", { name: "Tasks" })
      .click();
    // The tree also lists the architect's subtask on it; the team task is the root.
    const item = page.locator(".task-item.depth-0", { hasText: "team filter" });
    await item.locator(".team-chip", { hasText: "team:dev" }).waitFor();
    await item.click();
    await page
      .getByRole("region", { name: /^Task / })
      .locator(".team-chip")
      .waitFor();
    await page.screenshot({ path: `${SHOTS}/e4-team-task.png` });
  });
});
