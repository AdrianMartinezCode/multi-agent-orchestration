// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { MobileBar } from "../src/components/MobileBar.tsx";
import { Nav } from "../src/components/Nav.tsx";

/** A stand-in EventSource: the App only needs it to exist. */
class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const stubMedia = (narrow: boolean) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow && query === "(max-width: 699px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("fetch", async (path: string) => {
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (
      [
        "/api/agents",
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

const at = new Date(2026, 11, 9, 13, 21, 4).getTime();

type NavProps = Parameters<typeof Nav>[0];
const renderNav = (over: Partial<NavProps> = {}) => {
  const props: NavProps = {
    view: "threads",
    onView: vi.fn(),
    counts: { threads: 5, tasksOpen: 3, agentsBusy: 2, workflows: 3 },
    waiting: 0,
    onNeedsYou: vi.fn(),
    conn: "live",
    updatedAt: at,
    onPick: vi.fn(),
    ...over,
  };
  render(<Nav {...props} />);
  return props;
};

describe("Nav", () => {
  it("lists Threads, Tasks, Workflows, Agents, Plugins, Memory, Metrics and Database in order, each linking to its address", () => {
    renderNav();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("aria-label"))).toEqual([
      "Threads",
      "Tasks",
      "Workflows",
      "Agents",
      "Plugins",
      "Memory",
      "Gate",
      "Metrics",
      "Evals",
      "Database",
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/threads",
      "/tasks",
      "/workflows",
      "/agents",
      "/plugins",
      "/memory",
      "/gate",
      "/metrics",
      "/evals",
      "/db",
    ]);
    expect(links.map((a) => a.getAttribute("title"))).toEqual([
      "Threads",
      "Tasks",
      "Workflows",
      "Agents",
      "Plugins",
      "Memory",
      "Gate",
      "Metrics",
      "Evals",
      "Database",
    ]);
  });

  it("goes to Metrics on a plain click", () => {
    const props = renderNav();
    const link = screen.getByRole("link", { name: "Metrics" });
    expect(fireEvent.click(link)).toBe(false);
    expect(props.onView).toHaveBeenCalledWith("metrics");
  });

  it("counts the workflows, and shows no count until they have loaded", () => {
    renderNav();
    const text = (name: string) => {
      const id = screen
        .getByRole("link", { name })
        .getAttribute("aria-describedby");
      return id ? document.getElementById(id)?.textContent?.trim() : null;
    };
    expect(text("Workflows")).toBe("3");
    cleanup();
    renderNav({ counts: { threads: 5, tasksOpen: 3, agentsBusy: 2 } });
    expect(
      screen
        .getByRole("link", { name: "Workflows" })
        .getAttribute("aria-describedby"),
    ).toBeNull();
  });

  it("marks only the current section with aria-current=page", () => {
    renderNav({ view: "agents" });
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("aria-label"))).toEqual([
      "Agents",
    ]);
  });

  it("describes each link by its count: 5, 3 open, 2 busy, none for Database", () => {
    renderNav();
    const described = (name: string) =>
      screen.getByRole("link", { name }).getAttribute("aria-describedby");
    const text = (name: string) => {
      const id = described(name);
      return id ? document.getElementById(id)?.textContent?.trim() : null;
    };
    expect(text("Threads")).toBe("5");
    expect(text("Tasks")).toBe("3 open");
    expect(text("Agents")).toBe("2 busy");
    expect(described("Database")).toBeNull();
  });

  it("goes to the section on a plain click without following the link", () => {
    const props = renderNav();
    const link = screen.getByRole("link", { name: "Tasks" });
    const notPrevented = fireEvent.click(link);
    expect(notPrevented).toBe(false);
    expect(props.onView).toHaveBeenCalledWith("tasks");
    expect(props.onPick).toHaveBeenCalledTimes(1);
  });

  it("leaves a click with ctrl, meta or shift to the browser", () => {
    const props = renderNav();
    const link = screen.getByRole("link", { name: "Tasks" });
    for (const mod of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ]) {
      expect(fireEvent.click(link, mod)).toBe(true);
    }
    expect(props.onView).not.toHaveBeenCalled();
  });

  it.each([
    [2, "2 need you"],
    [1, "1 needs you"],
    [0, "Nothing waiting"],
  ])("names the needs-you button for %i waiting: %s", (waiting, name) => {
    const props = renderNav({ waiting });
    const button = screen.getByRole("button", { name });
    fireEvent.click(button);
    expect(props.onNeedsYou).toHaveBeenCalledTimes(1);
  });

  it("says Live with the time of the last update", () => {
    renderNav({ conn: "live", updatedAt: at });
    expect(screen.getByRole("status").textContent).toBe(
      "Live · updated 13:21:04",
    );
  });

  it("says just Live when nothing has arrived yet", () => {
    renderNav({ conn: "live", updatedAt: null });
    expect(screen.getByRole("status").textContent).toBe("Live");
  });

  it("says Connecting… and Reconnecting… for the other states", () => {
    renderNav({ conn: "connecting" });
    expect(screen.getByRole("status").textContent).toBe("Connecting…");
    cleanup();
    renderNav({ conn: "down" });
    expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
  });
});

describe("Nav: Gate", () => {
  const props = {
    view: "gate" as const,
    onView: () => {},
    waiting: 0,
    onNeedsYou: () => {},
    conn: "live" as const,
    updatedAt: null,
  };
  it("lists Gate between Memory and Metrics, with its open asks", () => {
    render(<Nav {...props} counts={{ gateAsks: 2 }} />);
    const names = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("aria-label"));
    expect(names.indexOf("Gate")).toBe(names.indexOf("Memory") + 1);
    expect(names.indexOf("Metrics")).toBe(names.indexOf("Gate") + 1);
    const link = screen.getByRole("link", { name: "Gate" });
    expect(link.getAttribute("href")).toBe("/gate");
    expect(within(link).getByText("2 asks")).toBeTruthy();
    cleanup();
    render(<Nav {...props} counts={{ gateAsks: 1 }} />);
    expect(screen.getByText("1 ask")).toBeTruthy();
  });
});

describe("Nav: Plugins", () => {
  const props = {
    view: "plugins" as const,
    onView: () => {},
    waiting: 3,
    onNeedsYou: () => {},
    conn: "live" as const,
    updatedAt: null,
  };
  const count = (name: string) => {
    const id = screen
      .getByRole("link", { name })
      .getAttribute("aria-describedby");
    return id ? document.getElementById(id) : null;
  };

  it("reads N to fix in the warn style when a plugin needs fixing", () => {
    render(<Nav {...props} counts={{ plugins: { total: 3, toFix: 2 } }} />);
    const el = count("Plugins");
    expect(el?.textContent?.trim()).toBe("2 to fix");
    expect(el?.className).toBe("nav-count warn");
  });

  it("reads the plain total when none needs fixing, and 0 when there are none", () => {
    render(<Nav {...props} counts={{ plugins: { total: 3, toFix: 0 } }} />);
    expect(count("Plugins")?.textContent?.trim()).toBe("3");
    expect(count("Plugins")?.className).toBe("nav-count");
    cleanup();
    render(<Nav {...props} counts={{ plugins: { total: 0, toFix: 0 } }} />);
    expect(count("Plugins")?.textContent?.trim()).toBe("0");
  });

  it("shows no count until the plugins have loaded", () => {
    render(<Nav {...props} counts={{}} />);
    expect(count("Plugins")).toBeNull();
  });

  it("leaves the needs-you pill to what waits, not to plugins", () => {
    render(<Nav {...props} counts={{ plugins: { total: 3, toFix: 2 } }} />);
    expect(screen.getByRole("button", { name: "3 need you" })).toBeTruthy();
  });
});

describe("MobileBar", () => {
  const bar = (over: Partial<Parameters<typeof MobileBar>[0]> = {}) => {
    const props = {
      title: "Threads",
      waiting: 0,
      menuOpen: false,
      onMenu: vi.fn(),
      onNeedsYou: vi.fn(),
      ...over,
    };
    render(<MobileBar {...props} />);
    return props;
  };

  it("shows the title as the page heading in a banner", () => {
    bar({ title: "Tasks" });
    const banner = screen.getByRole("banner");
    expect(within(banner).getByRole("heading", { level: 1 }).textContent).toBe(
      "Tasks",
    );
  });

  it("opens the menu from a button that reports whether it is open", () => {
    const props = bar({ menuOpen: true });
    const menu = screen.getByRole("button", { name: "Menu" });
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(menu);
    expect(props.onMenu).toHaveBeenCalledTimes(1);
  });

  it("reports a closed menu as aria-expanded=false", () => {
    bar({ menuOpen: false });
    expect(
      screen
        .getByRole("button", { name: "Menu" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it.each([
    [2, "2 need you"],
    [1, "1 needs you"],
  ])("names the needs-you button in words for %i waiting", (waiting, name) => {
    const props = bar({ waiting });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(props.onNeedsYou).toHaveBeenCalledTimes(1);
  });

  it("has no needs-you button when nothing waits", () => {
    bar({ waiting: 0 });
    expect(screen.queryByRole("button", { name: /need/ })).toBeNull();
  });
});

describe("App at a wide viewport", () => {
  it("shows the Sections nav and no Menu button", async () => {
    stubMedia(false);
    render(<App />);
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    expect(within(nav).getByRole("link", { name: "Threads" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
  });
});

describe("App at a narrow viewport", () => {
  beforeEach(() => stubMedia(true));

  it("shows the mobile bar and no Sections nav until the menu opens", async () => {
    render(<App />);
    const title = await screen.findByRole("heading", { level: 1 });
    expect(title.textContent).toBe("Threads");
    expect(title.closest("header")?.className).toBe("topbar");
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
  });

  it("opens the menu as a dialog with the links; picking one navigates and closes it", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Menu" }));
    const dialog = await screen.findByRole("dialog", { name: "Menu" });
    fireEvent.click(within(dialog).getByRole("link", { name: "Agents" }));
    expect(window.location.pathname).toBe("/agents");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Agents",
    );
  });
});

describe("navigation styles", () => {
  const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const read = (name: string) =>
    strip(readFileSync(join(process.cwd(), "web/src/styles", name), "utf8"));
  /** The body of the first `@media (query) { ... }` block. */
  const media = (css: string, query: string) => {
    const start = css.indexOf(`@media (${query})`);
    if (start < 0) return "";
    let depth = 0;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) {
        return css.slice(css.indexOf("{", start) + 1, i);
      }
    }
    return "";
  };
  const rule = (css: string, selector: string) =>
    css.match(
      new RegExp(
        `(?:^|[}\\s])${selector.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`,
      ),
    )?.[1] ?? "";

  it("gives the wide nav a 200px column on the --rail background", () => {
    const shell = read("shell.css");
    expect(shell).toContain("200px");
    expect(rule(shell, ".nav")).toContain("background: var(--rail)");
  });

  it("narrows the nav to 56px below 1100px and 48px below 700px", () => {
    const css = read("responsive.css");
    expect(media(css, "min-width: 700px) and (max-width: 1099px")).toContain(
      "56px",
    );
    expect(media(css, "max-width: 699px")).toContain("48px");
  });

  it("lets the top bar title shrink and truncate instead of overflowing", () => {
    const css = `${read("shell.css")}\n${read("responsive.css")}`;
    const h1 = rule(css, ".topbar h1");
    expect(h1).toContain("min-width: 0");
    expect(h1).toContain("text-overflow: ellipsis");
  });
});
