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
// role and project notes, lead none (the legacy topic is covered by unit and
// component tests). Screenshots go to data/browser/ for a human to look at.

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

/** Opens `agent`'s drawer by its address (ADR 0112) and its Memory tab,
 * which shows without Raw definition (that is in the Overview tab). */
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
  const drawer = page.getByRole("dialog", { name: `Agent ${agent}` });
  await drawer.getByRole("tab", { name: /^Memory/ }).click();
  const memory = page.getByRole("region", { name: "Memory" });
  await memory.scrollIntoViewIfNeeded();
  expect(await memory.isVisible()).toBe(true);
  expect(await page.locator("details.raw-definition").count()).toBe(0);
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
      // Each topic is a row that names its scope: Role, or the project.
      const text = (await memory.textContent()) ?? "";
      expect(text).toContain("Role · ");
      expect(text).toContain("my-app · ");
      await memory.locator("summary", { hasText: "testing" }).click();
      expect(await memory.textContent()).toContain("2 notes");
      await shot(page, `filled-${label}`);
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
