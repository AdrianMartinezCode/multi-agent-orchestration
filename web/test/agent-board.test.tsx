// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBoard } from "../src/components/AgentBoard.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type { AgentCard, TeamView } from "../src/wire.ts";

const realScroll = Element.prototype.scrollIntoView;

afterEach(() => {
  cleanup();
  Element.prototype.scrollIntoView = realScroll;
});

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "Builds things",
  lead: "lead",
  members: ["lead", "scout"],
};
const ml: TeamView = {
  id: "ml",
  name: "Machine learning",
  description: "Trains models",
  lead: "ml-planner",
  members: ["ml-planner"],
};
const ui: TeamView = {
  id: "ui",
  name: "UI quality",
  description: "",
  lead: "ui-lead",
  members: ["ui-lead", "ux-evaluator", "ui-designer"],
};

// Listed out of team order on purpose: the board, not the list, orders them.
const agents = [
  card("ui-designer"),
  card("ops"),
  card("scout"),
  card("ux-evaluator"),
  card("ml-planner"),
  card("researcher"),
  card("ui-lead", { name: "UI Lead" }),
  card("lead"),
];

const withTeams: UiState = { ...initialState, teams: [dev, ml, ui], agents };

const show = (state: UiState) =>
  render(
    <AgentBoard
      state={state}
      threads={[]}
      onDetails={() => {}}
      onThread={() => {}}
    />,
  );

const sections = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>("section.team-section"),
];
const section = (container: HTMLElement, key: string) =>
  container
    .querySelector<HTMLElement>(`#agents-team-${key}`)
    ?.closest("section");
const cardNames = (el: Element) =>
  [...el.querySelectorAll("article.agent-card")].map((a) =>
    a.getAttribute("aria-label"),
  );
const leadBadges = (el: Element) =>
  [...el.querySelectorAll(".badge")].filter((b) => b.textContent === "lead");

describe("AgentBoard with teams", () => {
  it("lists a section per team in team order, then No team, each labelled by its heading", () => {
    const { container } = show(withTeams);
    const all = sections(container);
    expect(all).toHaveLength(4);
    const labels = all.map((s) => s.getAttribute("aria-labelledby"));
    expect(labels).toEqual([
      "agents-team-dev",
      "agents-team-ml",
      "agents-team-ui",
      "agents-team-none",
    ]);
    for (const s of all) {
      const h = container.querySelector(
        `#${s.getAttribute("aria-labelledby")}`,
      );
      expect(h?.tagName).toBe("H3");
      expect(s.contains(h)).toBe(true);
    }
    expect(all[3]?.querySelector("h3")?.textContent).toBe("No team");
  });

  it("puts each team's agents in its section, lead first in members order", () => {
    const { container } = show(withTeams);
    expect(cardNames(section(container, "dev") as Element)).toEqual([
      "lead",
      "scout",
    ]);
    expect(cardNames(section(container, "ml") as Element)).toEqual([
      "ml-planner",
    ]);
    expect(cardNames(section(container, "ui") as Element)).toEqual([
      "UI Lead",
      "ux-evaluator",
      "ui-designer",
    ]);
    expect(cardNames(section(container, "none") as Element).sort()).toEqual([
      "ops",
      "researcher",
    ]);
  });

  it("heads a team with its name, team:<id> and its lead and size", () => {
    const { container } = show(withTeams);
    const devHead = section(container, "dev")?.querySelector(".team-head");
    expect(devHead?.querySelector("h3")?.textContent).toContain(
      "Software development",
    );
    expect(devHead?.querySelector("span.id")?.textContent).toBe("team:dev");
    expect(
      within(devHead as HTMLElement).getByText("lead: lead · 2 agents"),
    ).toBeTruthy();
  });

  it("names the lead by its display name and says '1 agent' for one", () => {
    const { container } = show(withTeams);
    const uiHead = section(container, "ui")?.querySelector(".team-head");
    expect(
      within(uiHead as HTMLElement).getByText("lead: UI Lead · 3 agents"),
    ).toBeTruthy();
    const mlHead = section(container, "ml")?.querySelector(".team-head");
    expect(
      within(mlHead as HTMLElement).getByText("lead: ml-planner · 1 agent"),
    ).toBeTruthy();
  });

  it("heads No team with its count and how it is reached", () => {
    const { container } = show(withTeams);
    const head = section(container, "none")?.querySelector(".team-head");
    expect(head?.querySelector("h3")?.textContent).toBe("No team");
    expect(
      within(head as HTMLElement).getByText(
        "2 agents · reached only by their own id",
      ),
    ).toBeTruthy();
  });

  it("shows the team description, and none when it is empty or missing", () => {
    const { container } = show(withTeams);
    expect(
      section(container, "dev")?.querySelector("p.team-desc")?.textContent,
    ).toBe("Builds things");
    expect(section(container, "ui")?.querySelector("p.team-desc")).toBeNull();
    cleanup();
    const gone = { ...ui, description: undefined } as unknown as TeamView;
    const again = show({ ...withTeams, teams: [dev, ml, gone] });
    expect(section(again.container, "ui")).toBeTruthy();
    expect(
      section(again.container, "ui")?.querySelector("p.team-desc"),
    ).toBeNull();
    expect(
      section(again.container, "none")?.querySelector(".team-desc"),
    ).toBeNull();
  });

  it("badges only each team's lead, first in its section", () => {
    const { container } = show(withTeams);
    for (const [key, lead] of [
      ["dev", "lead"],
      ["ml", "ml-planner"],
      ["ui", "UI Lead"],
    ] as const) {
      const s = section(container, key) as HTMLElement;
      const cards = s.querySelectorAll("article.agent-card");
      expect(cards[0]?.getAttribute("aria-label")).toBe(lead);
      expect(leadBadges(cards[0] as Element)).toHaveLength(1);
      expect(leadBadges(s)).toHaveLength(1);
    }
    expect(leadBadges(section(container, "none") as Element)).toHaveLength(0);
  });

  it("keeps a broken member in its team as an error card, not under No team", () => {
    const state: UiState = {
      ...withTeams,
      teams: [{ ...dev, members: ["lead", "scout", "busted"] }, ml, ui],
      agents: [...agents, card("busted", { error: "bad agent.md" })],
    };
    const { container } = show(state);
    const own = section(container, "dev") as HTMLElement;
    expect(cardNames(own)).toEqual(["lead", "scout", "busted"]);
    const broken = own.querySelector('article[aria-label="busted"]');
    expect(broken?.querySelector("p.error")?.textContent).toBe("bad agent.md");
    expect(
      section(container, "none")?.querySelector('[aria-label="busted"]'),
    ).toBeNull();
    expect(leadBadges(broken as Element)).toHaveLength(0);
  });
});

describe("AgentBoard team index", () => {
  it("summarises the agents and offers one button per group", () => {
    const { container } = show(withTeams);
    const index = container.querySelector("ul.team-index");
    expect(index?.getAttribute("aria-label")).toBe("Teams");
    expect(screen.getByText(/^8 agents ·/)).toBeTruthy();
    const buttons = within(index as HTMLElement).getAllByRole("button");
    expect(buttons).toHaveLength(4);
    const named = (name: string | RegExp) =>
      within(index as HTMLElement).getByRole("button", { name });
    expect(named("Go to Software development, 2 agents")).toBeTruthy();
    expect(named("Go to UI quality, 3 agents")).toBeTruthy();
    expect(named(/^Go to Machine learning, 1 agents?$/)).toBeTruthy();
    const none = named("Go to No team, 2 agents");
    expect(none.querySelector(".muted")?.textContent).toContain("2");
    expect(
      named("Go to UI quality, 3 agents").querySelector(".muted")?.textContent,
    ).toContain("3");
  });

  it("moves focus to a group's heading and scrolls to it", () => {
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      seen.push(this);
    });
    const { container } = show(withTeams);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Go to Software development, 2 agents",
      }),
    );
    const own = section(container, "dev") as HTMLElement;
    const heading = container.querySelector<HTMLElement>("#agents-team-dev");
    expect(heading?.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(heading);
    expect(seen.some((el) => el === own || el === heading)).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Go to No team, 2 agents" }),
    );
    expect(document.activeElement).toBe(
      container.querySelector("#agents-team-none"),
    );
  });
});

describe("AgentBoard without teams", () => {
  it("is one plain grid: no index, no team sections, no lead badge", () => {
    const { container } = show({ ...withTeams, teams: [] });
    expect(container.querySelector(".team-index")).toBeNull();
    expect(container.querySelector("section.team-section")).toBeNull();
    expect(container.querySelector(".team-head")).toBeNull();
    expect(container.querySelectorAll(".agent-grid")).toHaveLength(1);
    expect(container.querySelectorAll("article.agent-card")).toHaveLength(8);
    expect(leadBadges(container)).toHaveLength(0);
    const headings = [...container.querySelectorAll("h3")];
    expect(headings.every((h) => h.closest("article.agent-card"))).toBe(true);
  });
});

describe("AgentBoard with no agents", () => {
  it("says there are none yet and how to add one", () => {
    const { container } = show({ ...initialState, teams: [], agents: [] });
    const empty = container.querySelector(".empty");
    expect(empty?.textContent).toContain("No agents yet");
    expect(empty?.textContent).toContain(
      "Add a folder under agentbus/agents/ to create one.",
    );
    expect(container.querySelector("article.agent-card")).toBeNull();
  });
});

describe("agent card route badge", () => {
  it("badges an antigravity card antigravity, a claude-code card claude-code and a provider card neither", () => {
    const { container } = show({
      ...initialState,
      teams: [],
      agents: [
        card("agy", { route: "antigravity" }),
        card("claude", { route: "claude-code" }),
        card("native", { route: "provider" }),
      ],
    });
    const badges = (id: string) =>
      [
        ...container.querySelectorAll(
          `article[aria-label="${id}"] .card-tags .badge`,
        ),
      ].map((b) => b.textContent);
    expect(badges("agy")).toEqual(["antigravity"]);
    expect(badges("claude")).toEqual(["claude-code"]);
    expect(badges("native")).toEqual([]);
  });
});

describe("agent card name styling", () => {
  const css = readFileSync(
    resolve(process.cwd(), "web/src/styles/agents.css"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) =>
      (m[1] ?? "")
        .split(",")
        .map((s) => s.trim().replace(/\s+/g, " "))
        .some(
          (s) =>
            s === ".card-head h3" ||
            s === ".agent-card h3" ||
            s === ".agent-card .card-head h3",
        ),
    )
    .map((m) => m[2])
    .join(";");

  const head = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) =>
      (m[1] ?? "")
        .split(",")
        .some(
          (s) => s.trim().replace(/\s+/g, " ") === ".agent-card .card-head",
        ),
    )
    .map((m) => m[2])
    .join(";");

  // "Lead" must never break as "Lea/d": a name wraps between words, and a card
  // head that runs out of room wraps its status instead of squeezing the name.
  it("never breaks a name mid-word", () => {
    expect(rule).toMatch(/overflow-wrap:\s*normal/);
    expect(rule).toMatch(/word-break:\s*normal/);
    expect(rule).not.toMatch(/min-width:\s*0/);
  });

  it("lets the card head wrap instead of squeezing the name", () => {
    expect(head).toMatch(/flex-wrap:\s*wrap/);
  });
});
