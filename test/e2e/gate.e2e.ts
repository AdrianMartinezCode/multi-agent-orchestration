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

// The Gate page (ADR 0153, docs/design/gate-view/DESIGN.md) against the demo
// seed, whose gate decisions were made by the real rules: a traced ask, a
// traced denial, a traced allow and an ask recorded with recording off.
// Screenshots go to data/browser/ for a human to look at.

const SHOTS = "data/browser";
const PORT = 17798;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let url: string;
let origin: string;
let server: ChildProcess;
let browser: Browser;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-gate-"));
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
  origin = new URL(url).origin;
  browser = await chromium.launch();
}, 90_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

type Row = {
  id: number;
  decision: string;
  rule: string;
  traced: boolean;
  agent: string;
};

async function open(path: string, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(15_000);
  await page.goto(url); // the token's cookie
  await page.locator(".thread-item").first().waitFor();
  await page.goto(`${origin}${path}`);
  return page;
}
const decisions = async (page: Page): Promise<Row[]> =>
  (
    await page.evaluate<{ decisions: Row[] }>(
      "fetch('/api/gate/decisions?limit=50').then((r) => r.json())",
    )
  ).decisions;
const shot = (page: Page, name: string, width: number) =>
  page.screenshot({
    path: `${SHOTS}/e2e-gate-${name}-${width}.png`,
    fullPage: true,
  });
const noSidewaysScroll = (page: Page) =>
  page.evaluate<boolean>(
    "document.documentElement.scrollWidth <= window.innerWidth + 1",
  );

for (const width of [1440, 390]) {
  describe(`the Gate page at ${width} px`, () => {
    it("lists asks and denials by default, with allows behind a filter", async () => {
      const page = await open("/gate/decisions", width);
      await page.locator("table.gt-table").waitFor();
      const text = (await page.locator("table.gt-table").textContent()) ?? "";
      expect(text).toContain("tainted_thread/1");
      expect(text).not.toContain("allow");
      await shot(page, "list", width);
      await page.getByRole("button", { name: "Allows" }).click();
      // A locator, not waitForFunction: the page's CSP has no unsafe-eval.
      await page.locator("table.gt-table", { hasText: "allow" }).waitFor();
      expect(await page.url()).toContain("decision=allow");
      await page.close();
    });

    it("shows the layer strip and the proof tree of a recorded ask", async () => {
      const page = await open("/gate/decisions", width);
      const rows = await decisions(page);
      const ask = rows.find((d) => d.decision === "ask" && d.traced);
      expect(ask).toBeTruthy();
      await page.goto(`${origin}/gate/decisions/${ask?.id}`);
      await page.getByRole("tree", { name: "Proof tree" }).waitFor();
      const strip =
        (await page.getByRole("list", { name: "Layer steps" }).textContent()) ??
        "";
      expect(strip).toContain("decide_rule/4");
      expect(strip).toContain("tainted_thread/1");
      expect(strip).toContain("changed");
      await shot(page, "trace", width);
      await page.getByRole("button", { name: "Expand all" }).click();
      await page.waitForTimeout(400);
      const body = (await page.getByRole("tree").textContent()) ?? "";
      expect(body).toContain("! cut at");
      expect(body).toContain("Retry 1 of");
      await shot(page, "trace-expanded", width);
      await page.getByRole("button", { name: "Step through" }).click();
      await page.getByText(/^Port event 1 of \d+/).waitFor();
      await shot(page, "step-through", width);
      if (width > 700) expect(await noSidewaysScroll(page)).toBe(true);
      await page.close();
    });

    it("says a trace was not recorded and re-evaluates it", async () => {
      const page = await open("/gate/decisions", width);
      const rows = await decisions(page);
      const ask = rows.find((d) => d.decision === "ask" && !d.traced);
      expect(ask).toBeTruthy();
      await page.goto(`${origin}/gate/decisions/${ask?.id}`);
      await page.getByText("Trace not recorded.").waitFor();
      await shot(page, "not-recorded", width);
      await page
        .getByRole("button", { name: "Re-evaluate against current rules" })
        .click();
      await page.getByText("Re-evaluation, not the original trace.").waitFor();
      await shot(page, "re-evaluation", width);
      await page.close();
    });

    it("shows a denial with its rule and tree", async () => {
      const page = await open("/gate/decisions", width);
      const deny = (await decisions(page)).find(
        (d) => d.decision === "deny" && d.traced,
      );
      expect(deny).toBeTruthy();
      await page.goto(`${origin}/gate/decisions/${deny?.id}`);
      await page.getByRole("tree", { name: "Proof tree" }).waitFor();
      await shot(page, "denial", width);
      await page.close();
    });

    it("browses an agent's rules and facts", async () => {
      const page = await open("/gate/rules/agent%3Abuilder", width);
      await page.locator(".gt-entity").waitFor();
      expect(await page.locator(".gt-entity").textContent()).toContain(
        "bash_prefix/2",
      );
      await shot(page, "rules", width);
      await page.close();
    });

    it("explains an action from a stored decision and offers the recording setting", async () => {
      const page = await open("/gate/decisions", width);
      const ask = (await decisions(page)).find((d) => d.decision === "ask");
      await page.goto(`${origin}/gate/explain?from=${ask?.id}`);
      await expect
        .poll(() => page.locator("textarea").first().inputValue())
        .not.toBe("");
      await page.getByRole("button", { name: "Explain", exact: true }).click();
      await page.getByRole("heading", { name: "Result" }).waitFor();
      await shot(page, "explain", width);
      await page.goto(`${origin}/gate/decisions?traces=1`);
      await page
        .getByRole("radiogroup", { name: "Record decision traces" })
        .waitFor();
      expect(
        await page.getByRole("radio", { name: "Asks and denials" }).isChecked(),
      ).toBe(true);
      await shot(page, "recording", width);
      await page.close();
    });
  });
}
