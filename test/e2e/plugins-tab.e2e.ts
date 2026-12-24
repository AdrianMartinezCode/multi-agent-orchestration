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

// The Plugins tab on the demo database (ADR 0158): the list and its order, the
// address, a plugin's facts and commands, what it brings, the live refresh.

const SHOTS = "data/browser";
const PORT = 17803;
const TSX = join("node_modules", ".bin", "tsx");
let root: string;
let db: string;
let origin: string;
let token: string;
let server: ChildProcess;
let browser: Browser;
let page: Page;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nav = () => page.getByRole("navigation", { name: "Sections" });
const list = () => page.getByRole("navigation", { name: "Plugins" });
const pane = () => page.getByRole("main", { name: "Plugin" });
const open = async (path: string) => {
  // The startup token rides in the first address's query; keep it on every visit.
  await page.goto(`${origin}${path}${token}`);
  await page
    .locator(".stage")
    .waitFor({ state: "attached", timeout: 8000 })
    .catch(async (err) => {
      throw new Error(
        `${err.message}\n${page.url()}\n${(await page.locator("body").textContent())?.slice(0, 300)}`,
      );
    });
  // The view is up before `/api/plugins` answers: skeleton rows in the list,
  // "Loading plugins…" in the pane. Nothing below is about that state.
  await page
    .locator(".pl-skeletons, .pl-note-pane.muted")
    .first()
    .waitFor({ state: "detached", timeout: 8000 });
};
const hrefs = () =>
  list()
    .getByRole("link")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href")));

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-plugins-tab-"));
  db = join(root, "agents.db");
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
  const url = new URL(readFileSync(urlFile, "utf8").trim());
  origin = url.origin;
  token = url.search;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url.href);
  await page.locator(".thread-item").first().waitFor();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("the nav entry", () => {
  it("sits between Agents and Memory, reads 2 to fix, and leaves the needs-you pill alone", async () => {
    const names = await nav()
      .getByRole("link")
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    const at = names.indexOf("Plugins");
    expect(names[at - 1]).toBe("Agents");
    expect(names[at + 1]).toBe("Memory");
    const count = nav().locator("#nav-count-plugins");
    await expect.poll(() => count.textContent()).toBe("2 to fix");
    expect(await count.getAttribute("class")).toBe("nav-count warn");
    const pillTitle = () => page.locator(".needs-pill").getAttribute("title");
    // The pill reads "Loading…" until the needs list arrives.
    await expect.poll(pillTitle).toMatch(/need/);
    const pill = await pillTitle();
    await nav().getByRole("link", { name: "Plugins" }).click();
    await page.waitForURL(/\/plugins/);
    expect(await page.locator(".needs-pill").getAttribute("title")).toBe(pill);
  });
});

describe("the list", () => {
  it("lists faulty, video, audio in that order, with state and summary, and opens the first", async () => {
    await open("/plugins");
    await expect
      .poll(() => hrefs())
      .toEqual(["/plugins/faulty", "/plugins/video", "/plugins/audio"]);
    await page.waitForURL(/\/plugins\/faulty$/);
    const rows = list().getByRole("link");
    expect(await rows.nth(0).textContent()).toContain("broken");
    expect(await rows.nth(1).textContent()).toContain("code off");
    expect(await rows.nth(1).textContent()).toContain("2 agents, 1 off");
    expect(await rows.nth(2).textContent()).toContain(
      "2 agents · 1 team · 1 workflow",
    );
    expect(await rows.nth(2).locator(".dot").count()).toBe(1);
    expect(await list().locator("input").getAttribute("placeholder")).toBe(
      "Search plugins",
    );
  });

  it("filters as the human types", async () => {
    await list().getByRole("searchbox").fill("vid");
    expect(await hrefs()).toEqual(["/plugins/video"]);
    await list().getByRole("searchbox").fill("");
  });

  it("puts the picked plugin in the address, and Back and reload keep it", async () => {
    await list().getByRole("link").nth(1).click();
    await page.waitForURL(/\/plugins\/video$/);
    await list().getByRole("link").nth(2).click();
    await page.waitForURL(/\/plugins\/audio$/);
    await page.goBack();
    await page.waitForURL(/\/plugins\/video$/);
    await page.reload();
    await pane()
      .getByRole("heading", { name: "Video project agents" })
      .waitFor();
    expect(
      await list().getByRole("link").nth(1).getAttribute("aria-current"),
    ).toBe("page");
  });
});

describe("a plugin's page", () => {
  it("names the broken one by its registered id, with the manifest id and the fix", async () => {
    await open("/plugins/faulty");
    const text = async () => (await pane().textContent()) ?? "";
    await expect.poll(text).toContain("Manifest id");
    const t = await text();
    expect(t).toContain("broken · differs");
    expect(t).toContain("Set id: faulty in .agentbus/plugin.md");
    const cmds = await pane().locator(".cmd").allTextContents();
    expect(cmds).toContain("pnpm cli plugins remove faulty");
    expect(cmds).toContain("pnpm cli plugins add test/fixtures/plugins/broken");
    const agents = pane().getByRole("region", { name: "Agents" });
    expect(await agents.textContent()).toContain("broken.overseer");
    expect(await agents.textContent()).toContain("not loaded");
    // The page sits beside the list, inside the window.
    const box = await pane().boundingBox();
    expect(box?.x ?? 0).toBeGreaterThan(400);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1281);
    expect(box?.height ?? 0).toBeGreaterThan(300);
    await page.screenshot({ path: `${SHOTS}/plugins-tab-faulty.png` });
  });

  it("says code off once, naming the agent, and shows each fact's command", async () => {
    await open("/plugins/video");
    const notices = pane().locator(".notice");
    await expect.poll(() => notices.count()).toBe(1);
    const text = (await notices.textContent()) ?? "";
    expect(text).toContain("video.encoder");
    expect(text).toContain("Editor runs.");
    const trust = pane().locator(".pl-fact", { hasText: "Trust" });
    expect(await trust.locator(".cmd").textContent()).toBe(
      "pnpm cli plugins trust video",
    );
    const loading = pane().locator(".pl-fact", { hasText: "Loading" });
    expect(await loading.locator(".cmd").textContent()).toBe(
      "pnpm cli plugins disable video",
    );
    const editor = pane().locator(".pl-chip", { hasText: "video.editor" });
    expect(await editor.textContent()).not.toContain("code off");
    await page.screenshot({ path: `${SHOTS}/plugins-tab-video.png` });
  });

  it("shows what audio brings and links its items", async () => {
    await open("/plugins/audio");
    const heads = pane().locator(".pl-group h4");
    await expect
      .poll(() => heads.allTextContents())
      .toEqual([
        "Agents · 2",
        "Teams · 1",
        "Workflows · 1",
        "Shared skills · 1",
        "Rules · 1",
      ]);
    const rules = pane().getByRole("region", { name: "Rules" });
    expect(await rules.textContent()).toContain("no_verify_skip");
    expect(await rules.textContent()).toContain("firm");
    await pane().getByRole("link", { name: "audio.change" }).click();
    await page.waitForURL(/\/workflows\/audio\.change$/);
    await open("/plugins/audio");
    await pane().getByRole("link", { name: "audio.mixer" }).click();
    await page.waitForURL(/\/agents\/audio\.mixer$/);
  });

  it("has no button that changes a plugin", async () => {
    await open("/plugins/audio");
    await pane()
      .getByRole("heading", { name: "Audio project agents" })
      .waitFor();
    const buttons = await page.locator("main button").allTextContents();
    expect(
      buttons.filter((b) => /register|trust|enable|disable|remove/i.test(b)),
    ).toEqual([]);
  });

  it("answers an id the server does not have", async () => {
    await open("/plugins/nope");
    await expect
      .poll(async () => (await pane().textContent()) ?? "")
      .toContain("No plugin nope on this server.");
    await pane().getByRole("link", { name: "Show all plugins" }).click();
    await page.waitForURL(/\/plugins(\/faulty)?$/);
  });
});

describe("the chips that lead here", () => {
  it("open the plugin from the Agents tab and from the agent drawer", async () => {
    await open("/agents");
    await page.locator("#agents-plugin-audio").waitFor();
    await page
      .locator(".plugin-head a.origin-chip", { hasText: "audio" })
      .click();
    await page.waitForURL(/\/plugins\/audio$/);
    await open("/agents/audio.mixer");
    const dialog = page.getByRole("dialog", { name: "Agent audio.mixer" });
    await dialog.getByRole("region", { name: "From plugin" }).waitFor();
    await dialog.locator("a.origin-chip").click();
    await page.waitForURL(/\/plugins\/audio$/);
  });

  it("stay plain on the other tabs", async () => {
    await open("/workflows");
    await page.locator(".wf-row").first().waitFor();
    expect(await page.locator("main a.origin-chip").count()).toBe(0);
    await open("/tasks");
    await page.locator(".task-item").first().waitFor();
    expect(await page.locator("a.origin-chip").count()).toBe(0);
  });
});

describe("a plugin turned off from the terminal", () => {
  it("updates the open tab without a reload", async () => {
    await open("/plugins/video");
    const count = nav().locator("#nav-count-plugins");
    await expect.poll(() => count.textContent()).toBe("2 to fix");
    execFileSync(TSX, [
      "src/cli.ts",
      "plugins",
      "disable",
      "video",
      "--db",
      db,
    ]);
    // The server sees the CLI's write by a one-second poll, and the page reads again after a pause.
    const slow = { timeout: 20_000 };
    await expect
      .poll(async () => (await pane().textContent()) ?? "", slow)
      .toContain("Turned off.");
    await expect.poll(() => count.textContent(), slow).toBe("1 to fix");
    const row = list().getByRole("link").filter({ hasText: "Video project" });
    expect(await row.textContent()).toContain("off");
    execFileSync(TSX, ["src/cli.ts", "plugins", "enable", "video", "--db", db]);
    await expect.poll(() => count.textContent(), slow).toBe("2 to fix");
  }, 60_000);
});

describe("layout", () => {
  const noWrap = async () => {
    const cmds = pane().locator(".cmd");
    const n = await cmds.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const box = await cmds.nth(i).boundingBox();
      // One line of mono text is far below 40px; a wrapped one is taller.
      expect(box?.height ?? 0).toBeLessThan(40);
    }
  };

  it("keeps every command on one line at 1280px", async () => {
    await open("/plugins/faulty");
    await pane().locator(".cmd").first().waitFor();
    await noWrap();
  });

  it("keeps commands on one line and overflows nothing sideways at 390px", async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open("/plugins/faulty");
    await pane().locator(".cmd").first().waitFor();
    await noWrap();
    await expect
      .poll(() =>
        page.locator("html").evaluate((el) => el.scrollWidth > el.clientWidth),
      )
      .toBe(false);
    await page.screenshot({ path: `${SHOTS}/plugins-tab-faulty-390.png` });
    // One pane at a time: the list is back behind "‹ Plugins".
    await page.getByRole("link", { name: "‹ Plugins" }).click();
    await page.waitForURL(/\/plugins$/);
    await list().getByRole("link").first().waitFor();
  });
});
