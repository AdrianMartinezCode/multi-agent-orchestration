/// <reference lib="dom" />
// The page.evaluate callbacks below run in the browser, so they use DOM types.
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

// The evals page and the agent drawer's Evals tab (ADR 0162) in a real browser,
// where jsdom has no layout: the sub-tab row, the heat table, the Pareto plot and
// the weekly chart. Screenshots go to data/browser/ for a human to look at.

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
  root = mkdtempSync(join(tmpdir(), "e2e-evals-"));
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

/** Opens the page at `path` (the token is taken at the root first). */
async function open(path: string, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(10_000);
  await page.goto(url);
  await page.locator(".thread-item").first().waitFor();
  await page.evaluate(
    `history.pushState(null, "", ${JSON.stringify(path)});
     dispatchEvent(new PopStateEvent("popstate"));`,
  );
  return page;
}

const box = (page: Page, selector: string) =>
  page.locator(selector).first().boundingBox();

describe("/evals", () => {
  for (const [label, width] of [
    ["1440", 1440],
    ["390", 390],
  ] as const) {
    it(`shows the sub-tab row whole and under nothing (${label})`, async () => {
      for (const [name, path] of [
        ["overview", "/evals"],
        ["trends", "/evals/trends"],
      ] as const) {
        const page = await open(path, width);
        await page.locator(".ev-subtabs").waitFor();
        await page.locator(".ev-tile, .ev-card").first().waitFor();
        const tabs = await box(page, ".ev-subtabs");
        const tab = await box(page, ".ev-subtabs .tab");
        expect(tabs?.height ?? 0, `${name} row`).toBeGreaterThanOrEqual(30);
        expect(tab?.height ?? 0, `${name} tab`).toBeGreaterThanOrEqual(24);
        // Nothing paints over the row: the element under its centre is a tab.
        const hit = await page.evaluate(
          ({ x, y }) =>
            document.elementFromPoint(x, y)?.closest(".ev-subtabs") !== null,
          {
            x: (tab?.x ?? 0) + 6,
            y: (tab?.y ?? 0) + (tab?.height ?? 0) - 3,
          },
        );
        expect(hit, `${name} bottom of a tab is not covered`).toBe(true);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        if (width < 500) {
          const scrolls = await page.evaluate(() => {
            const el = document.querySelector(".ev-subtabs") as HTMLElement;
            return el.scrollWidth > el.clientWidth;
          });
          expect(scrolls, "the row scrolls sideways").toBe(true);
        }
        await page.screenshot({
          path: `${SHOTS}/e2e-evals-${name}-${label}.png`,
        });
        await page.close();
      }
    });
  }

  it("prints cost ticks on the Pareto plot, covers no label, and focuses every point", async () => {
    const page = await open("/evals", 1440);
    await page.locator(".ev-pareto a.ev-dot").first().waitFor();
    const result = await page.evaluate(() => {
      const root = document.querySelector(".ev-pareto") as Element;
      const rects = (sel: string) =>
        [...root.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
      const dots = [...root.querySelectorAll("a.ev-dot")];
      const hits = (a: DOMRect, b: DOMRect) =>
        a.left < b.right &&
        b.left < a.right &&
        a.top < b.bottom &&
        b.top < a.bottom;
      const covered: string[] = [];
      dots.forEach((d, i) => {
        const label = d
          .querySelector("text")
          ?.getBoundingClientRect() as DOMRect;
        dots.forEach((o, j) => {
          const c = o
            .querySelector("circle")
            ?.getBoundingClientRect() as DOMRect;
          if (i !== j && hits(label, c))
            covered.push(d.querySelector("text")?.textContent ?? "");
          const l2 = o
            .querySelector("text")
            ?.getBoundingClientRect() as DOMRect;
          if (i < j && hits(label, l2))
            covered.push(d.querySelector("text")?.textContent ?? "");
        });
      });
      return {
        covered,
        ticks: [...root.querySelectorAll("text.ev-tick")].map(
          (t) => t.textContent,
        ),
        tabindex: dots.map((d) => d.getAttribute("tabindex")),
        labels: dots.map((d) => d.getAttribute("aria-label")),
        n: rects("circle").length,
      };
    });
    expect(result.covered).toEqual([]);
    expect(
      result.ticks.filter((t) => /^\$\d/.test(t ?? "")).length,
    ).toBeGreaterThan(1);
    expect(result.tabindex.every((t) => t === "0")).toBe(true);
    expect(result.labels.every((l) => /success, \$/.test(l ?? ""))).toBe(true);
    // The keyboard reaches a point and Enter opens its agent.
    await page.locator(".ev-pareto a.ev-dot").first().focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await page.close();
  });

  it("opens an agent from a click anywhere in its heat-table row", async () => {
    const page = await open("/evals/table", 1440);
    const row = page
      .locator(".ev-heat tbody tr", { hasText: "Builder" })
      .first();
    await row.locator("td").nth(2).click();
    await page.getByRole("dialog", { name: "Agent builder" }).waitFor();
    expect(page.url()).toContain("/agents/builder");
    await page.close();
  });

  it("tints the team name cell apart from an agent's, in light and dark", async () => {
    for (const scheme of ["light", "dark"] as const) {
      const page = await open("/evals/table", 1440);
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator(".ev-team-row").first().waitFor();
      const bg = await page.evaluate(() => {
        const of = (el: Element | null) =>
          el ? getComputedStyle(el).backgroundColor : "";
        return {
          team: of(document.querySelector(".ev-team-row th")),
          agent: of(
            document.querySelector(".ev-heat tbody tr:not(.ev-team-row) th"),
          ),
        };
      });
      expect(bg.team, scheme).not.toBe(bg.agent);
      await page.screenshot({
        path: `${SHOTS}/e2e-evals-table-${scheme}.png`,
      });
      await page.close();
    }
  });
});

describe("runs", () => {
  for (const [label, width] of [
    ["1440", 1440],
    ["390", 390],
  ] as const) {
    it(`lists runs and opens a run's grid without a page scroll (${label})`, async () => {
      const page = await open("/evals/runs", width);
      await page.locator("table.ev-runs tbody tr").first().waitFor();
      expect(await page.locator("table.ev-runs tbody tr").count()).toBe(3);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `${SHOTS}/e2e-evals-runs-${label}.png` });
      await page.getByRole("link", { name: "Builder" }).first().click();
      await page.locator("table.ev-run-grid").waitFor();
      await page.locator(".ev-run-tiles .ev-tile").first().waitFor();
      // Every tile and cell has a real height: a grid row cannot collapse.
      const sizes = await page.evaluate(() => ({
        tiles: [...document.querySelectorAll(".ev-run-tiles .ev-tile")].map(
          (t) => t.getBoundingClientRect().height,
        ),
        cells: [...document.querySelectorAll("button.ev-trial")].map(
          (b) => b.getBoundingClientRect().height,
        ),
        wide: document.documentElement.scrollWidth,
      }));
      expect(sizes.tiles.length).toBe(4);
      expect(Math.min(...sizes.tiles)).toBeGreaterThanOrEqual(60);
      expect(sizes.cells.length).toBe(6);
      expect(Math.min(...sizes.cells)).toBeGreaterThanOrEqual(28);
      expect(sizes.wide).toBeLessThanOrEqual(width);
      // A cell opens its checks, and the keyboard reaches it.
      await page.locator("button.ev-trial.fail").first().focus();
      await page.keyboard.press("Enter");
      await page.locator(".ev-run-panel").waitFor();
      expect(await page.locator(".ev-run-panel").textContent()).toContain(
        "pnpm test exited 1",
      );
      await page.screenshot({ path: `${SHOTS}/e2e-evals-run-${label}.png` });
      await page.close();
    });
  }
});

describe("reports", () => {
  for (const [label, width] of [
    ["1440", 1440],
    ["390", 390],
  ] as const) {
    it(`shows the empty reports and proposals, and the overview's review card (${label})`, async () => {
      const page = await open("/evals/reports", width);
      await page.getByText("No reports yet.").waitFor();
      await page.getByText("No proposals yet.").waitFor();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: `${SHOTS}/e2e-evals-reports-${label}.png`,
      });
      await page.close();
      const over = await open("/evals", width);
      await over.getByRole("region", { name: "Latest review" }).waitFor();
      await over.getByText("No labelled failures yet.").waitFor();
      expect(
        await over.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await over.close();
    });
  }
});

describe("labels and calibration", () => {
  for (const [label, width] of [
    ["1440", 1440],
    ["390", 390],
  ] as const) {
    it(`lists disagreements first, with the calibration strip and keys (${label})`, async () => {
      const page = await open("/evals/labels", width);
      await page.locator(".ev-qitem").first().waitFor();
      const first = page.locator(".ev-qitem").first();
      expect(await first.getAttribute("class")).toContain("disagree");
      expect(await first.textContent()).toContain("caller rated");
      // 20 at a time, the rest behind a button.
      expect(await page.locator(".ev-qitem").count()).toBe(20);
      await page.getByRole("button", { name: /^Show \d+ more$/ }).waitFor();
      // One calibrated judge and one that is not yet.
      expect(await page.locator(".ev-calibration .ev-chip.ok").count()).toBe(1);
      expect(
        await page.locator(".ev-calibration .ev-chip.dashed").count(),
      ).toBe(1);
      const m = await page.evaluate(() => {
        const q = document.querySelector(".ev-qitem") as HTMLElement;
        const actions = q.querySelector(".ev-qitem-actions") as HTMLElement;
        const body = q.querySelector(".ev-qitem-body") as HTMLElement;
        return {
          wide: document.documentElement.scrollWidth,
          qh: q.getBoundingClientRect().height,
          // The actions sit under the judge's reasoning, never beside or over it.
          under:
            actions.getBoundingClientRect().top >=
            body.getBoundingClientRect().bottom - 1,
          rows: [...document.querySelectorAll(".ev-calibration li")].map(
            (l) => l.getBoundingClientRect().height,
          ),
        };
      });
      expect(m.wide).toBeLessThanOrEqual(width);
      expect(m.qh).toBeGreaterThanOrEqual(64);
      expect(m.under).toBe(true);
      expect(Math.min(...m.rows)).toBeGreaterThanOrEqual(28);
      // P labels the focused item and focus moves to the next one.
      await first.focus();
      await page.keyboard.press("p");
      expect(await first.textContent()).toContain("Labelled pass");
      expect(await first.getByRole("button", { name: "Undo" }).count()).toBe(1);
      expect(
        await page.evaluate(
          () => document.activeElement?.getAttribute("data-key") ?? "",
        ),
      ).not.toBe("");
      await page.screenshot({ path: `${SHOTS}/e2e-evals-labels-${label}.png` });
      await page.close();
    });
  }

  it("shows scout's judge tile dashed, grey and with a ~ in the drawer", async () => {
    const page = await open("/agents/scout?tab=evals", 1440);
    await page.locator(".ev-tile.uncalibrated").first().waitFor();
    const tile = await page.evaluate(() => {
      const t = document.querySelector(".ev-tile.uncalibrated") as HTMLElement;
      const v = t.querySelector(".ev-tile-value") as HTMLElement;
      return {
        border: getComputedStyle(t).borderTopStyle,
        value: v.textContent,
        colour: getComputedStyle(v).color,
        ink: getComputedStyle(document.body).color,
        chip: t.querySelector(".ev-chip.dashed")?.textContent,
        link: t.querySelector("a")?.getAttribute("href"),
      };
    });
    expect(tile.border).toBe("dashed");
    expect(tile.value?.startsWith("~")).toBe(true);
    expect(tile.colour).not.toBe(tile.ink);
    expect(tile.chip).toBe("uncalibrated");
    expect(tile.link).toBe("/evals/labels?rubric=covers-request");
    await page.close();
  });

  it("counts the queue in the nav", async () => {
    const page = await open("/evals", 1440);
    await page
      .getByText(/\d+ to label/)
      .first()
      .waitFor();
    await page.close();
  });
});

describe("the agent drawer's Evals tab", () => {
  for (const [label, width] of [
    ["1440", 1440],
    ["390", 390],
  ] as const) {
    it(`keeps the version labels apart and the last tick whole (${label})`, async () => {
      const page = await open("/agents/reviewer?tab=evals", width);
      await page.locator(".ev-chart svg").first().waitFor();
      const r = await page.evaluate(() => {
        const svg = document.querySelector(".ev-chart svg") as SVGElement;
        const edge = svg.getBoundingClientRect().right;
        const hits = (a: DOMRect, b: DOMRect) =>
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom;
        const shas = [...svg.querySelectorAll("text.mono")].map((t) =>
          t.getBoundingClientRect(),
        );
        let overlaps = 0;
        shas.forEach((a, i) => {
          shas.forEach((b, j) => {
            if (i < j && hits(a, b)) overlaps++;
          });
        });
        const ticks = [...svg.querySelectorAll("text.ev-tick")]
          .filter((t) => !t.classList.contains("mono"))
          .map((t) => t.getBoundingClientRect());
        return {
          overlaps,
          shas: shas.length,
          markers: svg.querySelectorAll("line.ev-version").length,
          maxRight: Math.max(
            ...ticks.map((t) => t.right),
            ...shas.map((s) => s.right),
          ),
          edge,
        };
      });
      expect(r.overlaps).toBe(0);
      expect(r.maxRight).toBeLessThanOrEqual(r.edge);
      await page.screenshot({ path: `${SHOTS}/e2e-evals-drawer-${label}.png` });
      await page.close();
    });
  }
});
