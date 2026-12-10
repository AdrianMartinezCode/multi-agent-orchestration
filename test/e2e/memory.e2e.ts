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

// The Memory section of the agent drawer (ADR 0125) against the demo seed,
// served with its own --memory folder as `pnpm sandbox:demo` does. Builder has
// role and project notes, researcher the tracked legacy MEMORY.md, lead none.
// Screenshots go to data/browser/ for a human to look at.

const SHOTS = "data/browser";
const PORT = 17797;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let url: string;
let server: ChildProcess;
let browser: Browser;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-memory-"));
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

/** Opens `agent`'s drawer by its address (ADR 0112) and scrolls to Memory,
 * which shows without opening Raw definition. */
async function memoryOf(agent: string, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(10_000);
  // The token is taken at the root; then the page moves to the agent's address.
  await page.goto(url);
  await page.locator(".thread-item").first().waitFor();
  await page.evaluate(
    `history.pushState(null, "", "/agents/${agent}");
     dispatchEvent(new PopStateEvent("popstate"));`,
  );
  await page.getByRole("dialog", { name: `Agent ${agent}` }).waitFor();
  const memory = page.getByRole("region", { name: "Memory" });
  await memory.scrollIntoViewIfNeeded();
  expect(await memory.isVisible()).toBe(true);
  expect(
    await page.locator("details.raw-definition").getAttribute("open"),
  ).toBeNull();
  return page;
}

const shot = (page: Page, name: string) =>
  page
    .getByRole("region", { name: "Memory" })
    .screenshot({ path: `${SHOTS}/e2e-memory-${name}.png` });

describe("agent memory in the drawer", () => {
  for (const [label, width] of [
    ["desktop", 1280],
    ["phone", 375],
  ] as const) {
    it(`shows role and project topics (${label})`, async () => {
      const page = await memoryOf("builder", width);
      const memory = page.getByRole("region", { name: "Memory" });
      const headings = await memory.locator("h5").allTextContents();
      expect(headings[0]).toBe("Role");
      expect(headings.some((h) => /^my-app-[0-9a-f]{6}/.test(h))).toBe(true);
      await memory.locator("summary", { hasText: "testing" }).click();
      expect(await memory.textContent()).toContain("2 notes");
      await shot(page, `filled-${label}`);
      await page.close();
    });

    it(`shows the legacy topic with the import hint (${label})`, async () => {
      const page = await memoryOf("researcher", width);
      const memory = page.getByRole("region", { name: "Memory" });
      await memory.locator("details.memory-topic summary").first().click();
      expect(await memory.textContent()).toContain("pnpm cli memory import");
      await shot(page, `legacy-${label}`);
      await page.close();
    });

    it(`says there are no notes yet when there are none (${label})`, async () => {
      const page = await memoryOf("lead", width);
      const memory = page.getByRole("region", { name: "Memory" });
      const text = await memory.textContent();
      expect(text).toContain(
        "No notes yet. The agent saves them with remember while it works.",
      );
      expect(text).not.toContain(root);
      await shot(page, `empty-${label}`);
      await page.close();
    });
  }
});
