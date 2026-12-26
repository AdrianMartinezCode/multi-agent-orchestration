// @vitest-environment jsdom
// The Memory view, step 2: By agent, the mode switch and the filter.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryView } from "../src/components/MemoryView.tsx";
import type { MemoryOverview } from "../src/memory-types.ts";
import {
  agentStats,
  filterTopics,
  type MemoryAddress,
  readAddress,
  splitMatches,
} from "../src/memory-view.ts";
import { agents, day, full, overview, topic } from "./memory-fixtures.ts";

afterEach(cleanup);

/** Builder also has role notes: 2 topics, 3 notes. */
const data: MemoryOverview = {
  ...overview,
  roles: [
    {
      agent: "builder",
      topics: [
        topic({
          name: "style",
          description: "Code style",
          notes: ["short functions", "prefer pnpm scripts"],
          modified: day(16),
        }),
        topic({ name: "git", notes: ["small commits"], modified: day(9) }),
      ],
    },
  ],
};

const addr = (over: Partial<MemoryAddress> = {}): MemoryAddress => ({
  mode: "agent",
  project: null,
  agent: null,
  q: "",
  ...over,
});

const show = (address: MemoryAddress, d: MemoryOverview | null = data) => {
  const onRoute = vi.fn();
  const view = render(
    <MemoryView
      data={d}
      error=""
      onRetry={() => {}}
      agents={agents}
      address={address}
      onRoute={onRoute}
    />,
  );
  const list = view.container.querySelector(".ld-list") as HTMLElement;
  const detail = view.container.querySelector(".ld-detail") as HTMLElement;
  return { ...view, onRoute, list, detail };
};
const hrefs = (list: HTMLElement, prefix: string) =>
  [...list.querySelectorAll(`a[href^="${prefix}"]`)].map((a) =>
    a.getAttribute("href"),
  );

describe("pure helpers", () => {
  it("sums an agent's notes over role and projects", () => {
    expect(agentStats(data, "builder")).toEqual({
      roleTopics: 2,
      projects: 2,
      topics: 5,
      notes: 11,
      latest: day(16),
    });
    expect(agentStats(data, "lead").notes).toBe(0);
    expect(agentStats(data, "lead").latest).toBeNull();
  });

  it("filters topics by name, description and note text, ignoring case", () => {
    const ts = data.roles[0]?.topics ?? [];
    expect(filterTopics(ts, "PNPM").map((t) => t.name)).toEqual(["style"]);
    expect(filterTopics(ts, "code style").map((t) => t.name)).toEqual([
      "style",
    ]);
    expect(filterTopics(ts, "GIT").map((t) => t.name)).toEqual(["git"]);
    expect(filterTopics(ts, "  ")).toHaveLength(2);
  });

  it("splits text into plain and matching parts", () => {
    expect(splitMatches("use PNPM and pnpm", "pnpm")).toEqual([
      { text: "use ", hit: false },
      { text: "PNPM", hit: true },
      { text: " and ", hit: false },
      { text: "pnpm", hit: true },
    ]);
    expect(splitMatches("abc", "")).toEqual([{ text: "abc", hit: false }]);
  });
});

describe("mode switch", () => {
  it("has two links in a Group memory nav, the active one aria-current=page", () => {
    const { list } = show(addr());
    const nav = within(list).getByRole("navigation", { name: "Group memory" });
    const [byProject, byAgent] = within(nav).getAllByRole("link");
    expect(byProject?.textContent).toBe("By project");
    expect(byProject?.getAttribute("href")).toBe("/memory");
    expect(byProject?.getAttribute("aria-current")).toBeNull();
    expect(byAgent?.textContent).toBe("By agent");
    expect(byAgent?.getAttribute("href")).toBe("/memory?by=agent");
    expect(byAgent?.getAttribute("aria-current")).toBe("page");
  });

  it("keeps the filter when the mode changes", () => {
    const { list } = show(addr({ q: "pnpm" }));
    const nav = within(list).getByRole("navigation", { name: "Group memory" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/memory?q=pnpm", "/memory?by=agent&q=pnpm"]);
  });

  it("goes to By project on a click", () => {
    const { list, onRoute } = show(addr());
    fireEvent.click(within(list).getByRole("link", { name: "By project" }));
    expect(onRoute.mock.calls[0]?.[0]).toEqual({ view: "memory", id: null });
  });
});

describe("By agent list", () => {
  it("lists every agent with its counts, newest first, and says when there are none", () => {
    const { list } = show(addr());
    expect(hrefs(list, "/memory?agent=")).toEqual([
      "/memory?agent=builder",
      "/memory?agent=reviewer",
      "/memory?agent=lead",
    ]);
    const item = (id: string) =>
      list.querySelector(`a[href="/memory?agent=${id}"]`) as HTMLElement;
    expect(item("builder").textContent).toContain(
      "2 role topics · 2 projects · 11 notes",
    );
    expect(item("reviewer").textContent).toContain(
      "0 role topics · 1 project · 6 notes",
    );
    expect(item("lead").textContent).toContain("No notes yet");
  });

  it("sorts with Sort agents and totals notes, repos and agents", () => {
    const { list } = show(addr());
    const select = within(list).getByRole("combobox", { name: "Sort agents" });
    const name = (
      within(select).getAllByRole("option") as HTMLOptionElement[]
    ).find((o) => o.textContent === "Name");
    fireEvent.change(select, { target: { value: name?.value } });
    expect(hrefs(list, "/memory?agent=")[0]).toBe("/memory?agent=builder");
    expect(hrefs(list, "/memory?agent=")[2]).toBe("/memory?agent=reviewer");
    expect(list.textContent).toContain("23 notes · 3 repos · 3 agents");
  });

  it("picks an agent on a click and marks it", () => {
    const { list, onRoute } = show(addr({ agent: "builder" }));
    expect(
      list
        .querySelector('a[href="/memory?agent=builder"]')
        ?.getAttribute("aria-current"),
    ).toBe("page");
    fireEvent.click(
      list.querySelector('a[href="/memory?agent=lead"]') as Element,
    );
    expect(onRoute.mock.calls[0]?.[0]).toEqual({
      view: "memory",
      id: null,
      query: { agent: "lead" },
    });
  });
});

describe("By agent detail", () => {
  it("shows the agent, its totals, role notes first and a card per project", () => {
    const { detail } = show(addr({ agent: "builder" }));
    expect(
      within(detail).getByRole("heading", { level: 2 }).textContent,
    ).toContain("builder");
    expect(detail.querySelector(".chip")?.textContent).toBe("team:dev");
    expect(
      within(detail)
        .getByRole("link", { name: "Agent details ›" })
        .getAttribute("href"),
    ).toBe("/agents/builder");
    expect(detail.textContent).toContain(
      `11 notes in 5 topics · role and 2 projects · updated ${full(day(16))}`,
    );
    expect(
      within(detail)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Role notes · every project", "Projects"]);
    const cards = [...detail.querySelectorAll(".card")];
    expect(cards.map((c) => c.querySelector("h4")?.textContent)).toEqual([
      "Role",
      "work/my-app",
      "forks/my-app",
    ]);
    expect(cards[1]?.textContent).toContain("/home/me/work/my-app");
    expect(
      [...detail.querySelectorAll("a")]
        .filter((a) => a.textContent === "Open repo ›")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/memory?project=my-app", "/memory?project=my-app-3a2623"]);
  });

  it("says an agent without notes has none yet", () => {
    const { detail } = show(addr({ agent: "lead" }));
    expect(detail.textContent).toContain(
      "lead has no notes yet. It saves them with remember while it works.",
    );
    expect(detail.querySelector(".card")).toBeNull();
  });

  it("says an unknown agent has no memory, and asks to pick when none is picked", () => {
    expect(show(addr({ agent: "ghost" })).detail.textContent).toContain(
      'No memory for "ghost". It may have been removed.',
    );
    cleanup();
    expect(show(addr()).detail.textContent).toContain(
      "Pick an agent to see its role notes and its notes per repo.",
    );
  });

  it("marks a fork's project card with the fork chip, and no other", () => {
    const { detail } = show(addr({ agent: "builder" }));
    const chipOf = (key: string) =>
      detail
        .querySelector(`h4[title="${key}"]`)
        ?.parentElement?.querySelector(".chip.fork");
    expect(chipOf("my-app-3a2623")?.textContent).toBe("fork");
    expect(chipOf("my-app")).toBeNull();
  });

  it("uses Agents as the back label", () => {
    show(addr({ agent: "builder" }));
    expect(screen.getByRole("link", { name: "‹ Agents" })).toBeTruthy();
  });
});

describe("the filter", () => {
  const project = (q: string, key: string | null = "my-app") =>
    show(addr({ mode: "project", project: key, q }));

  it("is a search input labelled Filter notes that replaces the address as you type", () => {
    const { list, onRoute } = project("");
    const input = within(list).getByRole("searchbox", { name: "Filter notes" });
    expect((input as HTMLInputElement).placeholder).toBe("Filter notes");
    fireEvent.change(input, { target: { value: "pnpm" } });
    expect(onRoute).toHaveBeenCalledWith(
      { view: "memory", id: null, query: { project: "my-app", q: "pnpm" } },
      { replace: true },
    );
  });

  it("clears with Escape", () => {
    const { list, onRoute } = project("pnpm");
    const input = within(list).getByRole("searchbox", { name: "Filter notes" });
    expect((input as HTMLInputElement).value).toBe("pnpm");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onRoute).toHaveBeenCalledWith(
      { view: "memory", id: null, query: { project: "my-app" } },
      { replace: true },
    );
  });

  it("lists only the repos with matches, with a count each and in the total", () => {
    const { list } = project("pnpm", null);
    expect(hrefs(list, "/memory?project=")).toEqual([
      "/memory?project=my-app&q=pnpm",
    ]);
    expect(list.textContent).toContain("1 match in 1 repo");
    expect(list.querySelector(".mi-meta .hit")?.textContent).toBe("1 match");
  });

  it("also matches Claude notes by body", () => {
    const { list, detail } = project("THURSDAY");
    expect(list.textContent).toContain("1 match in 1 repo");
    const claude = detail.querySelector(".card.claude") as HTMLElement;
    expect(claude.querySelectorAll("details.memory-topic")).toHaveLength(1);
    expect(claude.textContent).toContain("Release freeze");
  });

  it("keeps matching topics open with the matches in mark, and says so", () => {
    const { detail } = project("pnpm");
    const rows = [...detail.querySelectorAll<HTMLDetailsElement>("details")];
    expect(rows.map((r) => r.querySelector(".mt-name")?.textContent)).toEqual([
      "testing",
    ]);
    expect(rows[0]?.open).toBe(true);
    expect(
      [...detail.querySelectorAll("mark")].map((m) => m.textContent),
    ).toEqual(["pnpm"]);
    expect(detail.textContent).toContain(
      'Showing 1 topic that matches "pnpm".',
    );
    expect(detail.textContent).toContain('No topics match "pnpm" here.');
  });

  it("offers Clear filter in the detail, restoring the address without q", () => {
    const { detail, onRoute } = project("pnpm");
    fireEvent.click(
      within(detail).getByRole("button", { name: "Clear filter" }),
    );
    expect(onRoute).toHaveBeenCalledWith(
      { view: "memory", id: null, query: { project: "my-app" } },
      { replace: true },
    );
  });

  it("says nothing matches, with Clear filter, and shows no cards", () => {
    const { list, detail } = project("docker");
    expect(list.textContent).toContain('No notes match "docker".');
    expect(
      within(list).getByRole("button", { name: "Clear filter" }),
    ).toBeTruthy();
    expect(detail.querySelector(".card")).toBeNull();
  });

  it("keeps the status bar and Clear filter in the detail of a picked repo when nothing matches", () => {
    const { detail, onRoute } = project("docker");
    const bar = within(detail).getByRole("status");
    expect(bar.textContent).toContain('Showing 0 topics that match "docker".');
    expect(detail.textContent).toContain('No topics match "docker" here.');
    fireEvent.click(
      within(detail).getByRole("button", { name: "Clear filter" }),
    );
    expect(onRoute).toHaveBeenCalledWith(
      { view: "memory", id: null, query: { project: "my-app" } },
      { replace: true },
    );
  });

  it("does the same for a picked agent", () => {
    const { detail } = show(addr({ agent: "builder", q: "docker" }));
    expect(within(detail).getByRole("status").textContent).toContain(
      'Showing 0 topics that match "docker".',
    );
    expect(
      within(detail).getByRole("button", { name: "Clear filter" }),
    ).toBeTruthy();
  });

  it("filters By agent too: matches in the list, topics in the detail", () => {
    const { list, detail } = show(addr({ agent: "builder", q: "pnpm" }));
    expect(list.textContent).toContain("2 matches in 1 agent");
    expect(hrefs(list, "/memory?agent=")).toEqual([
      "/memory?agent=builder&q=pnpm",
    ]);
    expect(list.querySelector(".mi-meta .hit")?.textContent).toBe("2 matches");
    expect(detail.textContent).toContain('Showing 2 topics that match "pnpm".');
    expect(
      [...detail.querySelectorAll("details")].map(
        (d) => d.querySelector(".mt-name")?.textContent,
      ),
    ).toEqual(["style", "testing"]);
  });
});

describe("address of the view", () => {
  it("reads what addressRoute wrote", () => {
    expect(readAddress({ agent: "builder", q: "pnpm" })).toMatchObject({
      mode: "agent",
      agent: "builder",
      q: "pnpm",
    });
  });
});
