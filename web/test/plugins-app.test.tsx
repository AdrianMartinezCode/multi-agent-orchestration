// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { plugin } from "./plugin-fixtures.ts";

// The Plugins tab inside the whole page: its route, the nav count it feeds, the
// needs-you pill it leaves alone, and the chips that lead to it.

class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const plugins = [
  plugin({ id: "audio", agents: ["audio.mixer"] }),
  plugin({
    id: "video",
    name: "Video",
    agents: [],
    codeOff: ["video.enc"],
    trust: "none",
  }),
  plugin({
    id: "faulty",
    name: "Faulty",
    broken: "repo not found",
    agents: [],
  }),
  plugin({ id: "off", name: "Off", enabled: false, agents: [] }),
];
const agents = [
  { id: "audio.mixer", plugin: "audio", state: "idle", pending: 0, queued: 0 },
  { id: "video.enc", plugin: "video", state: "idle", pending: 0, queued: 0 },
];

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.stubGlobal("fetch", async (path: string) => {
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (path === "/api/plugins") return json({ plugins });
    if (path === "/api/agents") return json(agents);
    if (
      [
        "/api/teams",
        "/api/tasks",
        "/api/approvals",
        "/api/questions",
        "/api/threads",
      ].includes(path) ||
      path.startsWith("/api/log")
    ) {
      return json([]);
    }
    return json({ error: "nope" }, 404);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Plugins tab in the page", () => {
  it("counts the plugins to fix in the nav and leaves the needs-you pill alone", async () => {
    window.history.replaceState(null, "", "/plugins");
    render(<App />);
    const link = await screen.findByRole("link", { name: "Plugins" });
    await waitFor(() => {
      const id = link.getAttribute("aria-describedby");
      expect(id && document.getElementById(id)?.textContent).toBe("2 to fix");
    });
    expect(
      screen.getByRole("button", { name: "Nothing waiting" }),
    ).toBeTruthy();
  });

  it("opens the first plugin to fix at /plugins without adding to history, and lists all four", async () => {
    window.history.replaceState(null, "", "/plugins");
    const before = window.history.length;
    render(<App />);
    const list = await screen.findByRole("navigation", { name: "Plugins" });
    await waitFor(() =>
      expect(window.location.pathname).toBe("/plugins/faulty"),
    );
    expect(window.history.length).toBe(before);
    expect(
      within(list)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual([
      "/plugins/faulty",
      "/plugins/video",
      "/plugins/audio",
      "/plugins/off",
    ]);
  });

  it("opens the plugin in the address, and says so for one the server lacks", async () => {
    window.history.replaceState(null, "", "/plugins/nope");
    render(<App />);
    await screen.findByText("Show all plugins");
    expect(screen.getByRole("main", { name: "Plugin" }).textContent).toContain(
      "No plugin nope on this server.",
    );
  });

  it("links the origin chips of the Agents tab to the plugin, with a state dot in the index", async () => {
    window.history.replaceState(null, "", "/agents");
    render(<App />);
    const index = await screen.findByRole("list", { name: "Plugins" });
    const audio = within(index).getByRole("button", { name: /^audio/ });
    expect(audio.querySelector(".dot")).toBeTruthy();
    expect(audio.textContent).toContain("loaded");
    const head = document.querySelector(".plugin-head a.origin-chip");
    expect(head?.getAttribute("href")).toBe("/plugins/audio");
    const card = await screen.findByRole("article", { name: "audio.mixer" });
    expect(card.querySelector("a.origin-chip")?.getAttribute("href")).toBe(
      "/plugins/audio",
    );
  });

  it("shows an untrusted agent's trust command as an unbreakable .cmd on its card", async () => {
    window.history.replaceState(null, "", "/agents");
    render(<App />);
    const card = await screen.findByRole("article", { name: "video.enc" });
    const cmd = card.querySelector(".code-off-text code");
    expect(cmd?.className).toBe("cmd");
    expect(cmd?.textContent).toBe("pnpm cli plugins trust video");
  });

  it("names the Plugins view's two-pane grid apart from the Agents tab's .plugins index", async () => {
    window.history.replaceState(null, "", "/plugins/audio");
    const { container } = render(<App />);
    await screen.findByRole("navigation", { name: "Plugins" });
    expect(container.querySelector(".plugins-view")).toBeTruthy();
    expect(container.querySelector(".plugins")).toBeNull();
  });
});
