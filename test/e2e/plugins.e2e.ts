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

// What comes from an outside project plugin and what from this project, on the
// demo database (ADR 0154, epic E5): the origin chip, a band per plugin on the
// Agents tab with its state, and the chip wherever an agent is named.

const SHOTS = "data/browser";
const PORT = 17801;
const TSX = join("node_modules", ".bin", "tsx");
const FIXTURE_PATH = "test/fixtures/plugins/audio";
let root: string;
let db: string;
let server: ChildProcess;
let browser: Browser;
let page: Page;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const go = async (section: string) => {
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: section })
    .click();
};
const band = (id: string) =>
  page.locator(`section.plugin-section`, {
    has: page.locator(`#agents-plugin-${id}`),
  });

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  root = mkdtempSync(join(tmpdir(), "e2e-plugins-"));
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
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(readFileSync(urlFile, "utf8").trim());
  await page.locator(".thread-item").first().waitFor();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
});

describe("plugins on the Agents tab", () => {
  it("keeps core's teams first and unmarked", async () => {
    await go("Agents");
    const board = page.getByRole("main", { name: "Agents" });
    await board.locator("#agents-plugin-audio").waitFor();
    const heads = await board.locator(".team-head h3").allTextContents();
    // The ends are fixed; a team added to the repo goes in between.
    expect(heads[0]).toBe("Bug hunt");
    expect(heads.at(-1)).toBe("No team");
    expect(heads).toEqual(
      expect.arrayContaining([
        "Software development",
        "Evals",
        "Machine learning",
        "Onboarding",
        "UI quality",
      ]),
    );
    expect(
      await board
        .locator(
          ".team-section:not(.plugin-section .team-section) .origin-chip",
        )
        .count(),
    ).toBe(0);
    // Core comes before every plugin band.
    const order = await board
      .locator(":scope > .team-section, :scope > .plugin-section")
      .evaluateAll((els) =>
        els.map((e) =>
          e.classList.contains("plugin-section") ? "plugin" : "core",
        ),
      );
    // One core section per heading above, then the fixture's three plugins.
    expect(order).toEqual([
      ...heads.map(() => "core"),
      "plugin",
      "plugin",
      "plugin",
    ]);
    // The id of the broken plugin is not the word the index adds after it.
    expect(
      await board.getByRole("list", { name: "Plugins" }).textContent(),
    ).not.toContain("broken broken");
  });

  it("shows the audio band with its team and chipped cards", async () => {
    const audio = band("audio");
    expect(await audio.locator("h3#agents-plugin-audio").textContent()).toBe(
      "Audio project agents",
    );
    const head = audio.locator(".plugin-head");
    expect(await head.textContent()).toContain("v0.1.0 · 2 agents");
    expect(await head.textContent()).toContain("loaded");
    const team = audio.getByRole("region", { name: "Audio development" });
    expect(await team.textContent()).toContain("team:audio.dev");
    const mixer = team.getByRole("article", { name: "Mixer" });
    await mixer.locator(".origin-chip", { hasText: "audio" }).waitFor();
    expect(await mixer.textContent()).toContain("lead");
    await team
      .getByRole("article", { name: "Reviewer" })
      .locator(".origin-chip", { hasText: "audio" })
      .waitFor();
    for (const id of ["audio", "video", "faulty"]) {
      await band(id).screenshot({ path: `${SHOTS}/e5-band-${id}.png` });
    }
  });

  it("titles the chip with the plugin's path", async () => {
    // The chip on an agent's card links to the plugin's page (ADR 0159).
    const chip = band("audio")
      .getByRole("article", { name: "Mixer" })
      .locator(".origin-chip");
    expect(await chip.getAttribute("title")).toBe(
      `Open plugin audio · ${FIXTURE_PATH}`,
    );
  });

  it("shows a broken plugin with its error and how to remove it", async () => {
    const faulty = band("faulty");
    const head = (await faulty.locator(".plugin-head").textContent()) ?? "";
    expect(head).toContain("faulty");
    expect(head).toContain("broken");
    const notice = faulty.locator(".notice.bad");
    const text = (await notice.textContent()) ?? "";
    expect(text).toContain("overseer/agent.md");
    expect(text).toContain("manages_tasks");
    expect(text).toContain("pnpm cli plugins remove faulty");
  });

  it("shows code that is off, and the agent that does not run", async () => {
    const video = band("video");
    expect(await video.locator(".plugin-head").textContent()).toContain(
      "code off",
    );
    const notice = video.locator(".notice.warn");
    const text = (await notice.textContent()) ?? "";
    expect(text).toContain("pnpm cli plugins trust video");
    expect(text).toContain("video.encoder");
    await video.getByRole("article", { name: "Editor" }).waitFor();
    const encoder = video.getByRole("article", { name: "video.encoder" });
    expect(await encoder.textContent()).toContain("code off");
    // The untrusted code's load error is the notice's job, not a second red card.
    expect(await video.locator(".notice.bad").count()).toBe(0);
  });

  it("gives video one count of agents, the cards it shows, in the head, the group and the index", async () => {
    const video = band("video");
    expect(await video.locator(".plugin-head").textContent()).toContain(
      "v0.2.0 · 2 agents",
    );
    expect(await video.getByRole("article").count()).toBe(2);
    expect(await video.locator(".team-head").textContent()).toContain(
      "2 agents",
    );
    const button = page
      .getByRole("list", { name: "Plugins" })
      .locator("button", { hasText: "video" });
    expect((await button.textContent())?.replace(/\s+/g, " ").trim()).toBe(
      "video 2 code off",
    );
    // A dot comes before the state word (colour never stands alone).
    expect(await button.locator(".status .dot").count()).toBe(1);
    // The accessible name keeps the visible text whole (label in name).
    expect(await button.getAttribute("aria-label")).toContain(
      "video 2 code off",
    );
  });

  it("jumps to a plugin from the index and moves focus to its heading", async () => {
    const index = page.getByRole("list", { name: "Plugins" });
    expect(await index.textContent()).toContain("From plugins ·");
    await index
      .getByRole("button", { name: /^audio 2 loaded, go to plugin/ })
      .click();
    const focused = await page
      .locator("#agents-plugin-audio")
      .evaluate((el) => el === el.ownerDocument.activeElement);
    expect(focused).toBe(true);
  });

  it("shows no outside origin on core's cards", async () => {
    const lead = page
      .getByRole("region", { name: "Software development" })
      .getByRole("article", { name: "Lead" });
    expect(await lead.locator(".origin-chip").count()).toBe(0);
  });
});

describe("the chip wherever an agent is named", () => {
  it("is on the task row of a plugin's agent, and not on core's", async () => {
    await go("Tasks");
    const rows = page.locator(".task-item.depth-0");
    const mixer = rows.filter({ hasText: "audio.mixer" });
    await mixer.locator(".origin-chip", { hasText: "audio" }).waitFor();
    const core = rows.filter({ hasText: "team filter" });
    expect(await core.locator(".origin-chip").count()).toBe(0);
  });

  it("is on the thread row and the thread header", async () => {
    await go("Threads");
    const row = page.locator(".thread-item", {
      hasText: "Ramp the master gain",
    });
    await row.locator(".who .origin-chip", { hasText: "audio" }).waitFor();
    expect(await row.locator(".who").textContent()).toContain("audio.mixer");
    await row.click();
    const facts = page.locator(".thread-facts");
    // "with", the avatar's initial, then the id.
    expect(await facts.locator(".recipient").textContent()).toMatch(
      /^with\s*A\s*audio\.mixer/,
    );
    await facts.locator(".origin-chip", { hasText: "audio" }).waitFor();
    // The People panel names the plugin's agent with the chip too.
    await page
      .locator(".person-card", { hasText: "Mixer" })
      .locator(".origin-chip", { hasText: "audio" })
      .waitFor();
  });

  it("says who a core thread is with, without a chip", async () => {
    await page.locator(".thread-item", { hasText: "team filter" }).click();
    const facts = page.locator(".thread-facts");
    expect(await facts.textContent()).toContain("with Software development");
    expect(await facts.textContent()).toContain("team:dev");
    expect(await facts.locator(".origin-chip").count()).toBe(0);
  });

  it("names the plugin's team in the To select", async () => {
    const groups = await page
      .locator(".post select")
      .locator("optgroup")
      .evaluateAll((els) => els.map((g) => g.getAttribute("label")));
    expect(groups).toContain("audio · Audio development");
  });

  it("is in the details panel with a From plugin section", async () => {
    await go("Agents");
    await band("audio")
      .getByRole("button", { name: "details of audio.mixer" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Agent audio.mixer" });
    await dialog.getByRole("heading", { name: "Mixer" }).waitFor();
    await dialog
      .locator(".origin-chip", { hasText: "audio" })
      .first()
      .waitFor();
    const section = dialog.getByRole("region", { name: "From plugin" });
    const text = (await section.textContent()) ?? "";
    expect(text).toContain("Audio project agents");
    expect(text).toContain("v0.1.0");
    expect(text).toContain(FIXTURE_PATH);
    // The chip follows the name, ahead of Close, and the panel has its sections.
    // The agent drawer has tabs, so its title row holds the name.
    const order = await dialog
      .locator(".drawer-head .drawer-title-row")
      .evaluate((head) =>
        [...head.children].map((c) => c.tagName + (c.className || "")),
      );
    expect(order.slice(-3)).toEqual([
      "H2",
      "SPANorigin-chip",
      "BUTTONbtn ghost sm",
    ]);
    for (const name of ["Role", "Can talk to", "Budget"]) {
      await dialog.getByRole("region", { name }).waitFor();
    }
    expect(await dialog.locator(".error").count()).toBe(0);
    expect(await dialog.textContent()).not.toContain("no agent");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "details of builder" }).click();
    const core = page.getByRole("dialog", { name: "Agent builder" });
    await core.getByRole("heading", { name: "Builder" }).waitFor();
    expect(await core.locator(".origin-chip").count()).toBe(0);
    expect(
      await core.getByRole("region", { name: "From plugin" }).count(),
    ).toBe(0);
    await page.keyboard.press("Escape");
  });
});

describe("a plugin turned off or on from the terminal", () => {
  const plugins = (action: "enable" | "disable") =>
    execFileSync(TSX, ["src/cli.ts", "plugins", action, "audio", "--db", db]);

  it("updates the page without a reload", async () => {
    await go("Agents");
    await band("audio").getByRole("article", { name: "Mixer" }).waitFor();
    plugins("disable");
    const audio = band("audio");
    await audio.locator(".plugin-head", { hasText: "off" }).waitFor();
    // The cards go when the agents list is read again, a moment after the head.
    await expect.poll(() => audio.getByRole("article").count()).toBe(0);
    plugins("enable");
    // The head and the cards come from two reads, in either order.
    await audio.locator(".plugin-head", { hasText: "loaded" }).waitFor();
    await audio.getByRole("article", { name: "Mixer" }).waitFor();
  });
});

describe("narrow screens", () => {
  it("overflows nothing sideways", async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    // The sections sit behind a menu on a phone: open the route itself.
    const url = new URL(page.url());
    url.pathname = "/agents";
    await page.goto(url.href);
    await page.locator("#agents-plugin-audio").waitFor();
    // Layout settles after the cards arrive, so poll rather than read once.
    await expect
      .poll(() =>
        page.locator("html").evaluate((el) => el.scrollWidth > el.clientWidth),
      )
      .toBe(false);
    // The Agents view scrolls inside the page: it overflows nothing either.
    await expect
      .poll(() =>
        page
          .getByRole("main", { name: "Agents" })
          .evaluate((el) => el.scrollWidth > el.clientWidth),
      )
      .toBe(false);
    await band("video").screenshot({
      path: `${SHOTS}/e5-band-video-narrow.png`,
    });
    await band("faulty").screenshot({
      path: `${SHOTS}/e5-band-broken-narrow.png`,
    });
  });
});
