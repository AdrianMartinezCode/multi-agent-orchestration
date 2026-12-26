// @vitest-environment jsdom
// The Memory view, By project: repo list, repo detail, topic rows, states.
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
import { type MemoryAddress, readAddress } from "../src/memory-view.ts";
import {
  agents,
  day,
  full,
  overview,
  short,
  topic,
} from "./memory-fixtures.ts";

afterEach(cleanup);

const addr = (project: string | null): MemoryAddress => ({
  mode: "project",
  project,
  agent: null,
  q: "",
});

const show = (
  over: Partial<Parameters<typeof MemoryView>[0]> = {},
  data: MemoryOverview | null = overview,
) => {
  const onRoute = vi.fn();
  const onRetry = vi.fn();
  const view = render(
    <MemoryView
      data={data}
      error=""
      onRetry={onRetry}
      agents={agents}
      address={addr(null)}
      onRoute={onRoute}
      {...over}
    />,
  );
  const list = view.container.querySelector(".ld-list") as HTMLElement;
  const detail = view.container.querySelector(".ld-detail") as HTMLElement;
  return { ...view, onRoute, onRetry, list, detail };
};

const repoLink = (list: HTMLElement, key: string) =>
  list.querySelector(`a[href="/memory?project=${key}"]`) as HTMLElement;
const repoHrefs = (list: HTMLElement) =>
  [...list.querySelectorAll('a[href^="/memory?project="]')].map((a) =>
    a.getAttribute("href"),
  );
const cardOf = (detail: HTMLElement, name: string) =>
  [...detail.querySelectorAll(".card")].find(
    (c) => c.querySelector("h4")?.textContent === name,
  ) as HTMLElement;
const topics = (root: Element) => [
  ...root.querySelectorAll<HTMLDetailsElement>("details.memory-topic"),
];

describe("MemoryView repo list", () => {
  it("shows each repo as a link with title, path, date and the meta line", () => {
    const { list } = show();
    const a = repoLink(list, "my-app");
    // A fork has the same folder name, so the parent folder is shown too.
    expect(a.querySelector("[title]")?.textContent).toBe("work/my-app");
    expect(a.textContent).toContain("/home/me/work/my-app");
    expect(a.textContent).toContain(short(day(14)));
    expect(a.textContent).toContain("2 agents · 15 notes · Claude Code 4");
    expect(a.querySelector(".chip")).toBeNull();
  });

  it("marks a fork: its own title, a fork chip, its path, the key only in title and href", () => {
    const { list } = show();
    const a = repoLink(list, "my-app-3a2623");
    const title = a.querySelector('[title="my-app-3a2623"]');
    expect(title?.textContent).toBe("forks/my-app");
    expect(a.querySelector(".chip")?.textContent).toBe("fork");
    expect(a.textContent).toContain("/home/me/forks/my-app");
    expect(a.textContent).not.toContain("my-app-3a2623");
    expect(a.textContent).toContain("1 agent · 3 notes · no Claude Code notes");
  });

  it("says 0 agents for a repo only Claude knows", () => {
    const { list } = show();
    expect(repoLink(list, "docs-site").textContent).toContain(
      "0 agents · 2 notes · Claude Code 2",
    );
  });

  it("orders by recent update by default", () => {
    const { list } = show();
    expect(repoHrefs(list)).toEqual([
      "/memory?project=my-app-3a2623",
      "/memory?project=my-app",
      "/memory?project=docs-site",
    ]);
  });

  it("sorts with the Sort repos select: Recently updated, Name, Most notes", () => {
    const { list } = show();
    const select = within(list).getByRole("combobox", { name: "Sort repos" });
    const options = within(select).getAllByRole(
      "option",
    ) as HTMLOptionElement[];
    expect(options.map((o) => o.textContent)).toEqual([
      "Recently updated",
      "Name",
      "Most notes",
    ]);
    const pick = (label: string) =>
      fireEvent.change(select, {
        target: { value: options.find((o) => o.textContent === label)?.value },
      });
    pick("Name");
    expect(repoHrefs(list)[0]).toBe("/memory?project=docs-site");
    pick("Most notes");
    expect(repoHrefs(list)[0]).toBe("/memory?project=my-app");
  });

  it("totals notes, repos and agents", () => {
    const { list } = show();
    expect(list.textContent).toContain("20 notes · 3 repos · 3 agents");
  });

  it("uses the singular in the total line", () => {
    const one: MemoryOverview = {
      roles: [],
      projects: [
        {
          key: "a",
          path: "/w/a",
          agents: [],
          claude: {
            dir: "d",
            index: [],
            notes: [
              {
                file: "n.md",
                name: "n",
                description: "d",
                type: "user",
                body: "b",
                modified: day(1),
              },
            ],
          },
        },
      ],
    };
    const { list } = show({ agents: agents.slice(0, 1) }, one);
    expect(list.textContent).toContain("1 note · 1 repo · 1 agent");
    expect(list.textContent).toContain("0 agents · 1 note · Claude Code 1");
  });

  it("goes to the repo on a click, without replace, and leaves a ctrl-click to the browser", () => {
    const { list, onRoute } = show();
    const a = repoLink(list, "my-app");
    expect(fireEvent.click(a, { ctrlKey: true })).toBe(true);
    expect(onRoute).not.toHaveBeenCalled();
    expect(fireEvent.click(a)).toBe(false);
    expect(onRoute).toHaveBeenCalledOnce();
    expect(onRoute.mock.calls[0]?.[0]).toEqual({
      view: "memory",
      id: null,
      query: { project: "my-app" },
    });
    expect(onRoute.mock.calls[0]?.[1]?.replace).toBeFalsy();
  });

  it("marks only the picked repo with aria-current=page", () => {
    const { list } = show({ address: addr("my-app") });
    expect(repoLink(list, "my-app").getAttribute("aria-current")).toBe("page");
    expect(repoLink(list, "docs-site").getAttribute("aria-current")).toBeNull();
  });
});

describe("MemoryView repo detail", () => {
  const picked = () => show({ address: addr("my-app") });

  it("titles the repo with its path and sums up the notes", () => {
    const { detail } = picked();
    const h2 = within(detail).getByRole("heading", { level: 2 });
    expect(h2.textContent).toContain("my-app");
    expect(h2.textContent).toContain("/home/me/work/my-app");
    expect(detail.textContent).toContain(
      `15 notes: 11 from 2 agents, 4 of yours · updated ${full(day(14))}`,
    );
  });

  it("explains once what the agent reads, then groups Agents' notes and Your notes", () => {
    const { detail } = picked();
    const legend =
      "the agent reads these notes in every prompt; other topics load when it looks them up.";
    expect(detail.textContent?.split(legend).length).toBe(2);
    expect(
      within(detail)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Agents' notes", "Your notes"]);
    expect(
      [...detail.querySelectorAll(".card h4")].map((h) => h.textContent),
    ).toEqual(["builder", "reviewer", "Claude Code (your notes)"]);
  });

  it("gives each agent a card with team chip, meta and a link to all its notes", () => {
    const { detail } = picked();
    const builder = cardOf(detail, "builder");
    expect(builder.querySelector(".chip")?.textContent).toBe("team:dev");
    expect(builder.textContent).toContain(
      `2 topics · 5 notes · ${full(day(14))}`,
    );
    const link = within(builder).getByRole("link", {
      name: "All of builder's notes ›",
    });
    expect(link.getAttribute("href")).toBe("/memory?agent=builder");
    expect(cardOf(detail, "reviewer").textContent).not.toContain("team:");
  });

  it("gives the Claude notes their own read-only card", () => {
    const { detail } = picked();
    const card = cardOf(detail, "Claude Code (your notes)");
    expect(card.className).toContain("claude");
    expect(card.querySelector(".chip")?.textContent).toBe("read-only");
    expect(card.textContent).toContain(`4 notes · ${full(day(14))}`);
    expect(card.textContent).toContain(
      "From ~/.claude/projects/-home-me-work-my-app/memory. Agents don't see these unless you opt this repo in.",
    );
  });

  it("shows the Claude path as is when dir is already a full path", () => {
    const withDir = (dir: string): MemoryOverview => ({
      ...overview,
      projects: overview.projects.map((p) =>
        p.key === "my-app" && p.claude
          ? { ...p, claude: { ...p.claude, dir } }
          : p,
      ),
    });
    const full = "/home/me/.claude/projects/-home-me-work-my-app/memory";
    const { detail } = show({ address: addr("my-app") }, withDir(full));
    expect(cardOf(detail, "Claude Code (your notes)").textContent).toContain(
      `From ${full}. Agents`,
    );
  });

  it("marks a fork in the repo title, and no other repo", () => {
    const fork = show({ address: addr("my-app-3a2623") }).detail;
    expect(fork.querySelector("h2 .chip.fork")?.textContent).toBe("fork");
    cleanup();
    expect(picked().detail.querySelector("h2 .chip")).toBeNull();
  });

  it("says no agent has notes for a repo only Claude knows", () => {
    const { detail } = show({ address: addr("docs-site") });
    expect(detail.textContent).toContain(
      "No agent has notes for this repo yet.",
    );
    expect(topics(cardOf(detail, "Claude Code (your notes)"))).toHaveLength(2);
  });

  it("keeps the Claude card, saying there are no notes, for a repo without them", () => {
    const { detail } = show({ address: addr("my-app-3a2623") });
    const card = cardOf(detail, "Claude Code (your notes)");
    expect(card.textContent).toContain("No Claude Code notes for this repo.");
    expect(topics(card)).toHaveLength(0);
  });
});

describe("MemoryTopic rows", () => {
  const builder = () => {
    const { detail } = show({ address: addr("my-app") });
    return cardOf(detail, "builder");
  };

  it("is a closed details with marker, name, preview, count and short date", () => {
    const [testing] = topics(builder());
    expect(testing?.open).toBe(false);
    const summary = testing?.querySelector("summary") as HTMLElement;
    expect(summary.querySelector(".mt-chev")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(summary.querySelector('[translate="no"]')?.textContent).toBe(
      "testing",
    );
    expect(summary.querySelector(".mt-preview")?.textContent).toBe("use pnpm");
    expect(summary.textContent).toContain(`2 notes · ${short(day(14))}`);
    expect(summary.textContent).not.toContain(full(day(14)));
  });

  it("marks an always topic and a read-only topic with chips", () => {
    const [testing, build] = topics(builder());
    const chip = testing?.querySelector("summary .chip") as HTMLElement;
    expect(chip.textContent).toBe("always loaded");
    expect(chip.className).toContain("always");
    expect(build?.querySelector("summary .chip")).toBeNull();
    const { detail } = show({ address: addr("my-app") });
    const legacy = topics(cardOf(detail, "reviewer"))[1];
    expect(legacy?.querySelector("summary .chip")?.textContent).toBe(
      "read-only",
    );
  });

  it("shows the description and every note when opened", () => {
    const [testing] = topics(builder());
    (testing as HTMLDetailsElement).open = true;
    expect(testing?.textContent).toContain("How tests run here");
    expect(
      [...(testing?.querySelectorAll("li") ?? [])].map((li) => li.textContent),
    ).toEqual(["use pnpm", "run vitest"]);
  });

  it("shows a Claude row with title, type chip, hook and short date, and the body when opened", () => {
    const { detail } = show({ address: addr("my-app") });
    const [first] = topics(cardOf(detail, "Claude Code (your notes)"));
    const summary = first?.querySelector("summary") as HTMLElement;
    expect(summary.textContent).toContain("Small PRs");
    const chip = summary.querySelector(".chip") as HTMLElement;
    expect(chip.textContent).toBe("feedback");
    expect(chip.className).toContain("chip");
    expect(summary.querySelector(".mt-preview")?.textContent).toBe(
      "Keep PRs under 300 lines",
    );
    expect(summary.textContent).toContain(short(day(14)));
    (first as HTMLDetailsElement).open = true;
    expect(first?.textContent).toContain("Split changes into small PRs.");
    expect(first?.textContent).toContain(
      `small-prs.md · feedback · modified ${full(day(14))}`,
    );
  });
});

describe("MemoryView states", () => {
  it("says Loading memory… with skeleton bars and an empty detail", () => {
    const { list, detail, container } = show({}, null);
    expect(within(list).getByRole("status").textContent).toContain(
      "Loading memory…",
    );
    expect(container.querySelector(".skeleton")).toBeTruthy();
    expect(detail.textContent?.replace("‹ Repos", "").trim()).toBe("");
  });

  it("offers Try again when the load failed", () => {
    const { list, onRetry } = show({ error: "boom" }, null);
    expect(within(list).getByRole("alert").textContent).toContain(
      "Couldn't load memory.",
    );
    fireEvent.click(within(list).getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("explains an empty memory", () => {
    const { list } = show({}, { projects: [], roles: [] });
    expect(list.textContent).toContain(
      "No notes yet. Agents save notes with remember while they work; your Claude Code notes for these repos show here too.",
    );
  });

  it("asks to pick a repo when none is picked", () => {
    const { detail } = show();
    expect(detail.textContent).toContain(
      "Pick a repo to see what your agents and you have noted about it.",
    );
  });

  it("says an unknown repo has no memory, keeps the list and falls back to no other repo", () => {
    const { detail, list } = show({ address: addr("ghost") });
    expect(detail.textContent).toContain(
      'No memory for "ghost". It may have been removed.',
    );
    expect(repoHrefs(list)).toHaveLength(3);
    expect(detail.querySelector(".card")).toBeNull();
  });
});

describe("MemoryView layout", () => {
  it("wraps list and detail as memory ld, picked when a repo is picked", () => {
    const { container } = show({ address: addr("my-app") });
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("memory")).toBe(true);
    expect(root.classList.contains("ld")).toBe(true);
    expect(root.classList.contains("picked")).toBe(true);
    cleanup();
    expect(show().container.querySelector(".picked")).toBeNull();
  });

  it("has a ‹ Repos link back to /memory", () => {
    const { onRoute } = show({ address: addr("my-app") });
    fireEvent.click(screen.getByRole("link", { name: "‹ Repos" }));
    expect(onRoute.mock.calls[0]?.[0]).toEqual({ view: "memory", id: null });
  });
});

describe("MemoryView repos that share a key", () => {
  const forkPath = "/home/demo/forks/my-app";
  const workPath = "/home/demo/work/my-app";
  const repo = (path: string, description: string, modified: string) => ({
    key: "my-app",
    path,
    agents: [
      {
        agent: "builder",
        key: "my-app",
        topics: [
          topic({ name: "t", description, modified, notes: ["a note"] }),
        ],
      },
    ],
    claude: null,
  });
  const twins: MemoryOverview = {
    roles: [],
    projects: [
      repo(forkPath, "Notes of the fork", day(12)),
      repo(workPath, "Notes of the work copy", day(11)),
      {
        key: "docs-site",
        path: "/home/demo/work/docs-site",
        agents: [],
        claude: null,
      },
    ],
  };
  const rowOf = (list: HTMLElement, path: string) =>
    [...list.querySelectorAll<HTMLElement>("a.mem-item")].find((a) =>
      a.textContent?.includes(path),
    ) as HTMLElement;
  const selectedRows = (list: HTMLElement) => [
    ...list.querySelectorAll("a.mem-item.selected"),
  ];
  const projectOf = (a: Element) =>
    new URL(a.getAttribute("href") ?? "", "http://x").searchParams.get(
      "project",
    );

  it("titles them by parent folder and leaves other repos as they are", () => {
    const { list } = show({}, twins);
    const titles = [...list.querySelectorAll(".mi-title")].map(
      (t) => t.textContent,
    );
    expect(titles.sort()).toEqual(["docs-site", "forks/my-app", "work/my-app"]);
  });

  it("goes to the picked repo's path, shows its notes and selects one row", () => {
    const { list, onRoute, rerender, detail } = show({}, twins);
    fireEvent.click(rowOf(list, workPath));
    const query = onRoute.mock.calls[0]?.[0].query;
    expect(query).toEqual({ project: workPath });
    rerender(
      <MemoryView
        data={twins}
        error=""
        onRetry={() => {}}
        agents={agents}
        address={readAddress(query)}
        onRoute={onRoute}
      />,
    );
    expect(detail.textContent).toContain("Notes of the work copy");
    expect(detail.textContent).not.toContain("Notes of the fork");
    expect(selectedRows(list)).toEqual([rowOf(list, workPath)]);
  });

  it("opens the first of them for an old address by key, with one row selected", () => {
    const { list, detail } = show({ address: addr("my-app") }, twins);
    expect(detail.textContent).toContain("Notes of the fork");
    expect(selectedRows(list)).toEqual([rowOf(list, forkPath)]);
  });

  it("links each of them by path in the By agent view", () => {
    const address: MemoryAddress = {
      mode: "agent",
      project: null,
      agent: "builder",
      q: "",
    };
    const { detail } = show({ address }, twins);
    const links = within(detail).getAllByRole("link", { name: "Open repo ›" });
    expect(links.map(projectOf).sort()).toEqual([forkPath, workPath]);
  });
});
