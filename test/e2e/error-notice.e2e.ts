import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  startTasksSandbox,
  type TasksSandbox,
} from "../../scripts/sandbox-tasks.ts";

// A long error takes its own room: it lies over no control of the thread view,
// on a phone or a desktop. Screenshots go to data/browser/.

const SHOTS = "data/browser";
const LONG = "the server could not take this message ".repeat(30).trim();
let root: string;
let sandbox: TasksSandbox;
let browser: Browser;

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-error-"));
  sandbox = await startTasksSandbox({ root, port: 0, stepMs: 10 });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await sandbox?.close();
  rmSync(root, { recursive: true, force: true });
});

it("stays in sight when the details drawer is over its row", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  await page.goto(sandbox.url);
  const { origin } = new URL(sandbox.url);
  const sent = await page.request.post(`${origin}/api/messages`, {
    headers: { origin },
    data: { to: "researcher", body: "Which queue fits?" },
  });
  const { thread } = (await sent.json()) as { thread: string };
  // The send fails only after the drawer is open.
  let fail = () => {};
  const opened = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route("**/api/messages", async (route) => {
    await opened;
    await route.fulfill({ status: 500, json: { error: LONG } });
  });
  await page.goto(`${origin}/threads/${thread}`);
  const box = page.getByRole("textbox", { name: /^message to/ });
  await box.fill("again");
  await box.press("Enter");
  await page.getByRole("button", { name: "Details" }).click();
  fail();
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  // A click fails if something else lies over the button.
  await dismiss.click({ timeout: 5000 });
  await expect.poll(() => dismiss.count()).toBe(0);
  await page.close();
});

it.each([390, 1280, 1440])("covers no control at %i px", async (width) => {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  // The first load trades the link's token for the session cookie.
  await page.goto(sandbox.url);
  const { origin } = new URL(sandbox.url);
  const sent = await page.request.post(`${origin}/api/messages`, {
    headers: { origin },
    data: { to: "researcher", body: "Which queue fits?" },
  });
  expect(sent.status()).toBe(201);
  const { thread } = (await sent.json()) as { thread: string };
  // A busy thread, so its header offers Stop.
  await page.route("**/api/threads", async (route) => {
    const response = await route.fetch();
    const threads = (await response.json()) as object[];
    await route.fulfill({
      response,
      json: threads.map((t) => ({ ...t, active: 1 })),
    });
  });
  await page.route("**/api/messages", (route) =>
    route.fulfill({ status: 500, json: { error: LONG } }),
  );
  await page.goto(`${origin}/threads/${thread}`);
  await page.getByRole("button", { name: "Stop" }).waitFor({ timeout: 10000 });
  const box = page.getByRole("textbox", { name: /^message to/ });
  await box.fill("again");
  await box.press("Enter");
  const notice = page.getByRole("alert").filter({ hasText: "could not take" });
  await notice.waitFor();
  await page.screenshot({ path: join(SHOTS, `error-notice-${width}.png`) });

  const over = await notice.boundingBox();
  if (!over) throw new Error("the notice has no box");
  const covered: string[] = [];
  const controls = page.locator("button:visible, textarea:visible, a:visible");
  for (const control of await controls.all()) {
    const name =
      (await control.getAttribute("aria-label")) ??
      (await control.textContent()) ??
      "";
    if (name === "Dismiss") continue;
    const at = await control.boundingBox();
    if (
      at &&
      at.x < over.x + over.width &&
      over.x < at.x + at.width &&
      at.y < over.y + over.height &&
      over.y < at.y + at.height
    ) {
      covered.push(name);
    }
  }
  expect(covered).toEqual([]);
  // The notice itself is on screen, and can be dismissed.
  expect(over.y + over.height).toBeLessThanOrEqual(800);
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect.poll(() => notice.count()).toBe(0);
  await page.close();
});
