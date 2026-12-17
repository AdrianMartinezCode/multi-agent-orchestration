// @vitest-environment jsdom
// The Memory page inside the App: the address, the nav entry and its count.
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { Nav } from "../src/components/Nav.tsx";
import { agents, overview } from "./memory-fixtures.ts";

class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const serve = (memory: () => Response) =>
  vi.stubGlobal("fetch", async (path: string) => {
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (path === "/api/memory") return memory();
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
  window.history.replaceState(null, "", "/memory?project=my-app");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("App at /memory", () => {
  it("shows the repo detail, the Memory link as current and its note count", async () => {
    serve(() => new Response(JSON.stringify(overview), { status: 200 }));
    render(<App />);
    const h2 = await screen.findByRole("heading", { level: 2, name: /my-app/ });
    expect(h2.textContent).toContain("/home/me/work/my-app");
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const link = within(nav).getByRole("link", { name: "Memory" });
    expect(link.getAttribute("href")).toBe("/memory");
    expect(link.getAttribute("aria-current")).toBe("page");
    await waitFor(() => {
      const id = link.getAttribute("aria-describedby");
      expect(id ? document.getElementById(id)?.textContent?.trim() : null).toBe(
        "20 notes",
      );
    });
  });

  it("says Couldn't load memory. with Try again when the request fails", async () => {
    serve(() => new Response(JSON.stringify({ error: "x" }), { status: 500 }));
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load memory.");
    expect(
      within(alert).getByRole("button", { name: "Try again" }),
    ).toBeTruthy();
  });
});

describe("Nav memory count", () => {
  const renderNav = (counts: Parameters<typeof Nav>[0]["counts"]) =>
    render(
      <Nav
        view="memory"
        onView={vi.fn()}
        counts={counts}
        waiting={0}
        onNeedsYou={vi.fn()}
        conn="live"
        updatedAt={null}
      />,
    );
  const text = () => {
    const id = screen
      .getByRole("link", { name: "Memory" })
      .getAttribute("aria-describedby");
    return id ? document.getElementById(id)?.textContent?.trim() : null;
  };

  it("counts the notes", () => {
    renderNav({ memoryNotes: 31 });
    expect(text()).toBe("31 notes");
  });

  it("says 1 note for one", () => {
    renderNav({ memoryNotes: 1 });
    expect(text()).toBe("1 note");
  });

  it("shows no count until the notes have loaded", () => {
    renderNav({});
    expect(
      screen
        .getByRole("link", { name: "Memory" })
        .getAttribute("aria-describedby"),
    ).toBeNull();
  });
});
