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

/** Teams of the repo that the page must show; a new team adds to them, so the
 * checks below fix the ends of the list and not its length. */
const DEMO_TEAMS = [
  "Software development",
  "Evals",
  "Machine learning",
  "Onboarding",
  "UI quality",
];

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
  // The thread list is the first thing on the page; the roster is in the Agents view.
  await page.locator(".thread-item").first().waitFor();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("teams on the page", () => {
  it("groups the Agents view by team, lead first, No team last", async () => {
    // The roster left the thread list: the Agents view lists every agent.
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: "Agents" })
      .click();
    const board = page.getByRole("main", { name: "Agents" });
    await board.locator(".team-head h3").first().waitFor();
    const headings = await board.locator(".team-head h3").allTextContents();
    // The ends are fixed; a team added to the demo goes in between.
    expect(headings[0]).toBe("Software development");
    expect(headings.at(-1)).toBe("No team");
    expect(headings).toEqual(expect.arrayContaining(DEMO_TEAMS));
    const dev = board.getByRole("region", { name: "Software development" });
    expect(
      await dev.getByRole("article").first().getAttribute("aria-label"),
    ).toBe("Lead");
    await board.screenshot({ path: `${SHOTS}/e4-roster.png` });
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: "Threads" })
      .click();
    await page.locator(".post select").waitFor();
  });

  it("lists the agents of a thread in its People tab", async () => {
    await page.locator(".thread-item", { hasText: "team filter" }).click();
    const tab = page.getByRole("tab", { name: "People" });
    expect(await tab.getAttribute("aria-selected")).toBe("true");
    const people = page.getByRole("list", { name: "Agents in this thread" });
    await people.waitFor();
    await people.getByRole("button", { name: "Open lead's details" }).waitFor();
    await page.locator(".flow").screenshot({ path: `${SHOTS}/e4-people.png` });
  });

  it("offers teams above the agents in To", async () => {
    const select = page.locator(".post select");
    const groups = await select
      .locator("optgroup")
      .evaluateAll((els) => els.map((g) => g.getAttribute("label")));
    expect(groups.slice(0, 2)).toEqual(["Teams", "Software development"]);
    expect(groups).toEqual(expect.arrayContaining(DEMO_TEAMS));
    // The demo's plugins follow core's groups, named after their plugin (ADR 0154).
    expect(groups.slice(-3)).toEqual([
      "No team",
      "audio · Audio development",
      "video · No team",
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
      .getByRole("navigation", { name: "Sections" })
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
