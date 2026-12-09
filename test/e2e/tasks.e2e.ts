import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  startTasksSandbox,
  type TasksSandbox,
} from "../../scripts/sandbox-tasks.ts";

// The Tasks view against `pnpm sandbox:tasks` (ADR 0070): the researcher,
// played by a scripted query(), runs a task live; the page shows its run and
// two worker rows as they start and finish. Screenshots go to data/browser/.

const SHOTS = "data/browser";
let root: string;
let sandbox: TasksSandbox;
let browser: Browser;

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-tasks-"));
  sandbox = await startTasksSandbox({ root, port: 0, stepMs: 600 });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await sandbox?.close();
  rmSync(root, { recursive: true, force: true });
});

it("hands the researcher a task and shows its run and two workers live", async () => {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(sandbox.url);
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: "Tasks" })
    .click();
  await page.locator(".new-task select").selectOption("researcher");
  const box = page.getByRole("textbox", { name: "task" });
  await box.fill("Which durable queue fits local agents?");
  await box.press("Enter");

  const panel = page.getByRole("region", { name: /^Task t_/ });
  // Live: a worker shows as running before the run ends.
  const running = panel.locator(".subagent-row.running", {
    hasText: "research-worker",
  });
  await running.first().waitFor();
  await page.screenshot({ path: join(SHOTS, "e2e-task-running.png") });

  await panel.getByText(/Report: runs\/t_\w+\/report\.md/).waitFor();
  const workers = panel.locator(".subagent-row", {
    hasText: "research-worker",
  });
  await expect(workers.count()).resolves.toBe(2);
  await expect(panel.locator(".subagent-row.completed").count()).resolves.toBe(
    3,
  );
  await expect(
    panel.locator(".task-head .task-state").textContent(),
  ).resolves.toBe("completed");
  await page.screenshot({ path: join(SHOTS, "e2e-task-done.png") });
  expect(errors).toEqual([]);
});
