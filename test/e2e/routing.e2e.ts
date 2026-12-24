import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type RoutingSandbox,
  startRoutingSandbox,
} from "../../scripts/sandbox-routing.ts";

// The page against `pnpm sandbox:routing`'s setup (ADR 0062): native agents
// on a chain, a router and a fixed model, served by a fake OpenAI-compatible
// server. Screenshots go to data/browser/ for a human to look at.

const SHOTS = "data/browser";
let root: string;
let sandbox: RoutingSandbox;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-routing-"));
  sandbox = await startRoutingSandbox({ root, port: 0 });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await sandbox?.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(sandbox.url);
  // The thread list is the first thing on the page (the roster is in the Agents view).
  await page.getByRole("navigation", { name: "Threads" }).waitFor();
});

/** Starts a new thread with `agent` and waits for its reply bubble. */
async function ask(agent: string, text: string, reply: string) {
  await page.getByRole("button", { name: "New thread" }).click();
  await page.locator(".post select").selectOption(agent);
  const box = page.getByRole("textbox", { name: `message to ${agent}` });
  await box.fill(text);
  await box.press("Enter");
  const bubble = page.locator("article.bubble.theirs", { hasText: reply });
  await bubble.waitFor();
  return bubble;
}

/** An agent's details, from its card in the thread's People tab. */
async function openDetails(agent: string) {
  await page.getByRole("button", { name: `Open ${agent}'s details` }).click();
}

/** Picks a tab of the open agent drawer; its count, if any, follows the label. */
async function openTab(label: string) {
  await page
    .getByRole("tablist", { name: / sections$/ })
    .getByRole("tab", { name: new RegExp(`^${label}`) })
    .click();
}

/** The Loop is in the drawer's Activity tab. A turn's steps are fetched when
 * it is opened (ADR 0177), so this waits for them to be shown. */
async function openLastTurn(agent: string) {
  await openDetails(agent);
  await openTab("Activity");
  const loop = page.getByRole("region", { name: "Loop" });
  const turn = loop.locator("details.turn").first();
  await turn.locator("summary").click();
  await turn.locator("ol.steps > li").first().waitFor();
  return loop;
}

/** The model routing of the open agent drawer, inside its "Raw definition"
 * (ADR 0111) in the Overview tab. */
async function routingOf() {
  await openTab("Overview");
  const raw = page.locator("details.raw-definition");
  if ((await raw.getAttribute("open")) === null)
    await raw.locator("summary").click();
  return page.getByRole("region", { name: "Model routing" });
}

describe("model routing on the page", () => {
  it("a chain falls back on 429 and shows the attempts and the cooling model", async () => {
    const bubble = await ask(
      "helper",
      "What is a message queue?",
      "Answer from backup: What is a message queue?",
    );
    expect(await bubble.locator("header").innerText()).toContain("by backup");
    await page.screenshot({ path: `${SHOTS}/e2e-routing-chain-reply.png` });

    const loop = await openLastTurn("helper");
    const attempts = loop.getByRole("list", { name: "Model attempts" });
    expect(await attempts.locator("li").allInnerTexts()).toEqual([
      "primary failed (rate limited, 429)",
      "backup answered",
    ]);
    expect(await loop.innerText()).toContain("model reply 1 by backup");

    const routing = await routingOf();
    const members = await routing
      .getByRole("list", { name: "Chain models" })
      .locator("li")
      .allInnerTexts();
    expect(members[0]).toMatch(
      /^primary fake\/primary-429 · cooling until .* \(rate limited\)/,
    );
    expect(members[1]).toMatch(/^backup fake\/backup · ready/);
    await page.screenshot({
      path: `${SHOTS}/e2e-routing-chain-details.png`,
      fullPage: true,
    });
  });

  it("the next turn skips the cooling model", async () => {
    await ask("helper", "And a topic?", "Answer from backup: And a topic?");
    const loop = await openLastTurn("helper");
    const attempts = loop.getByRole("list", { name: "Model attempts" });
    expect(await attempts.locator("li").allInnerTexts()).toEqual([
      "primary skipped (cooling down)",
      "backup answered",
    ]);
  });

  it("a router sends a bug report to its code rule's model", async () => {
    await ask(
      "triage",
      "There is a bug in the login form",
      "Answer from coder: There is a bug in the login form",
    );
    const loop = await openLastTurn("triage");
    expect(await loop.innerText()).toContain("router by-task: code → coder");
    const routing = await routingOf();
    expect(await routing.innerText()).toContain(
      "code: match \\bbug\\b → coder",
    );
    await page.screenshot({
      path: `${SHOTS}/e2e-routing-router.png`,
      fullPage: true,
    });
  });

  it("a router's default goes through the chain", async () => {
    await ask("triage", "Write a haiku", "Answer from backup: Write a haiku");
    const loop = await openLastTurn("triage");
    expect(await loop.innerText()).toContain("router by-task: default → free");
  });

  it("a fixed model answers with no fallback", async () => {
    await ask("steady", "Hello", "Answer from backup: Hello");
    await openDetails("steady");
    const routing = await routingOf();
    expect(await routing.innerText()).toContain("Fixed model: no fallback.");
  });
});
