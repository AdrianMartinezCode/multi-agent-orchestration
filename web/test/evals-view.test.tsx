// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { Nav, SECTIONS } from "../src/components/Nav.tsx";
import { type EvalScorecard, rateFrom } from "../src/evals.ts";
import { kpis, paretoPoints, weekStart } from "../src/evals-view.ts";
import type { Route } from "../src/route.ts";
import type { TeamView } from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const now = Date.now();
const thisWeek = weekStart(now);
const lastWeek = weekStart(now - 7 * 86_400_000);
const eff = (cost: number) => ({
  costPerSuccessUsd: cost,
  turnsPerTask: 8,
  toolCallsPerTask: 20,
  medianWallSeconds: 60,
});
const week = (w: string, pass: number, n: number, cost = 0.5) => ({
  week: w,
  tasks: n,
  canceled: 0,
  success: { ...rateFrom(pass, n), failed: n - pass },
  efficiency: eff(cost),
});
const card = (
  target: string,
  pass: number,
  n: number,
  cost = 0.5,
): EvalScorecard =>
  ({
    target,
    profile: "coder",
    dimensions: ["success", "rating", "efficiency"],
    total: {
      week: "all",
      tasks: n,
      canceled: 0,
      success: { ...rateFrom(pass, n), failed: n - pass },
      rating: {
        ...rateFrom(0, 0),
        good: 0,
        mixed: 0,
        bad: 0,
        auto: { good: 0, mixed: 0, bad: 0 },
      },
      efficiency: eff(cost),
    },
    weeks: [
      week(lastWeek, Math.round(pass / 2), Math.round(n / 2), cost),
      week(thisWeek, pass - Math.round(pass / 2), n - Math.round(n / 2), cost),
    ],
    versions: [],
  }) as EvalScorecard;

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "",
  lead: "builder",
  members: ["builder", "reviewer"],
  workflows: [],
};
const errors = ["feedback", "ops", "plugin-onboarder"].map((id) => ({
  file: `/home/amart/repo/agents/${id}/agent.md`,
  field: "eval_profile",
  problem: 'no profile "operator" in evals/profiles',
}));
const cards = [
  card("builder", 28, 34, 0.4),
  card("reviewer", 2, 3),
  card("audio.mixer", 9, 12, 0.9),
];

const open = (
  onRoute: (r: Route) => void = () => {},
  sub: string | null = null,
  query?: Record<string, string>,
) => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          since: null,
          bucket: "week",
          scorecards: cards,
          errors,
        }),
      ),
  );
  return render(
    <EvalsView
      sub={sub}
      query={query}
      teams={[dev]}
      names={{
        builder: "Builder",
        reviewer: "Reviewer",
        "audio.mixer": "Mixer",
      }}
      onRoute={onRoute}
    />,
  );
};

describe("the nav (check 12)", () => {
  it("has Evals right after Metrics, and N to label only above 0", () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(ids.indexOf("evals")).toBe(ids.indexOf("metrics") + 1);
    const nav = (toLabel: number) => (
      <Nav
        view="evals"
        onView={() => {}}
        counts={{ toLabel }}
        waiting={0}
        onNeedsYou={() => {}}
        conn="live"
        updatedAt={null}
      />
    );
    const { rerender } = render(nav(14));
    expect(screen.getByText("14 to label")).toBeTruthy();
    const link = (name: string) => screen.queryByRole("link", { name });
    expect(link("Evals, 14 items to label")).toBeTruthy();
    rerender(nav(1));
    expect(link("Evals, 1 item to label")).toBeTruthy();
    rerender(nav(0));
    expect(screen.queryByText(/to label/)).toBeNull();
    expect(link("Evals")).toBeTruthy();
  });
});

describe("EvalsView", () => {
  it("shows the six sub-tabs (check 12)", async () => {
    open();
    await screen.findByText("Success, this week");
    expect(
      screen.getAllByRole("tab").map((t) => t.firstChild?.textContent),
    ).toEqual([
      "Overview",
      "Agents and teams",
      "Trends",
      "Runs",
      "Labels",
      "Reports",
    ]);
  });

  it("says 3 agents can't be scored, with a Show list", async () => {
    open();
    const note = await screen.findByRole("status");
    expect(note.textContent).toContain(
      "3 agents can't be scored: missing profiles",
    );
    fireEvent.click(within(note).getByRole("button", { name: "Show" }));
    expect(note.textContent).toContain("agents/ops/agent.md");
    expect(note.textContent).not.toContain("/home/");
  });

  it("shows the KPIs with the change vs last week, and no colour when the intervals overlap (check 13)", async () => {
    const { container } = open();
    const kpi = await screen.findByRole("region", {
      name: "Success, this week",
    });
    expect(kpi.textContent).toContain("vs last week");
    expect(kpi.textContent).toContain("interval overlaps: no clear change");
    expect(kpi.querySelector(".ev-delta.flat")).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Rating, this week" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Cost per success, this week" }),
    ).toBeTruthy();
    expect(container.textContent).toContain("No review yet");
  });

  it("colours a clear change and signs it", () => {
    const wide = [card("a", 40, 40), card("b", 5, 40)];
    const [success] = kpis(wide, now);
    expect(success?.change).toMatch(/^[+−]\d+ pts vs last week \(\d+%\)$/);
  });

  it("prints a number and n in every heat cell, hatches n < 5, and marks plugin rows (check 14)", async () => {
    const calls: Route[] = [];
    const { container } = open((r) => calls.push(r), "table");
    const table = await screen.findByRole("table");
    expect(within(table).getByText("82%")).toBeTruthy();
    expect(within(table).getByText("n 34")).toBeTruthy();
    expect(within(table).getByText("2 of 3")).toBeTruthy();
    expect(container.querySelector("td.ev-cell-small")).toBeTruthy();
    expect(container.querySelector("td.ev-cell-none")?.textContent).toBe("—");
    const mixer = within(table)
      .getByRole("link", { name: "Mixer" })
      .closest("tr") as HTMLElement;
    expect(mixer.querySelector(".origin-chip")).toBeTruthy();
    const link = within(table).getByRole("link", { name: "Builder" });
    expect(link.getAttribute("href")).toBe("/agents/builder?tab=evals");
    fireEvent.click(link);
    expect(calls.at(-1)).toEqual({
      view: "agents",
      id: "builder",
      query: { tab: "evals" },
    });
    expect(container.querySelector("tr.ev-team-row")?.textContent).toContain(
      "Software development",
    );
    expect(within(table).getAllByRole("row")[1]?.textContent).toContain(
      "Software development",
    );
  });

  it("filters by team and source and keeps them in the address (check 14)", async () => {
    const calls: Route[] = [];
    open((r) => calls.push(r), "table");
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Source"), {
      target: { value: "plugins" },
    });
    expect(calls.at(-1)).toEqual({
      view: "evals",
      id: "table",
      query: { source: "plugins" },
    });
    cleanup();
    open(() => {}, "table", { source: "plugins" });
    const table = await screen.findByRole("table");
    expect(within(table).queryByRole("link", { name: "Builder" })).toBeNull();
    expect(within(table).getByRole("link", { name: "Mixer" })).toBeTruthy();
  });

  it("labels every Pareto point, says n ≥ 5, and paints plugins apart (check 15)", async () => {
    const { container } = open();
    await screen.findByText("Success, this week");
    const plot = container.querySelector(".ev-pareto") as HTMLElement;
    expect(within(plot).getByText("Builder")).toBeTruthy();
    expect(within(plot).getByText("Mixer")).toBeTruthy();
    expect(within(plot).queryByText("Reviewer")).toBeNull();
    expect(plot.textContent).toContain("n ≥ 5");
    expect(container.querySelector(".ev-dot.plugin")).toBeTruthy();
    expect(
      paretoPoints(cards).filter((d) => d.frontier).length,
    ).toBeGreaterThan(0);
  });
});
