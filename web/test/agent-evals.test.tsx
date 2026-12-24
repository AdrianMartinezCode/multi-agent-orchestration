// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import { DimTile } from "../src/components/evals/DimTile.tsx";
import {
  type EvalRate,
  type EvalScorecards,
  type EvalWeek,
  rateFrom,
} from "../src/evals.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wk = (week: string, pass: number, n: number): EvalWeek => ({
  week,
  tasks: n,
  canceled: 0,
  success: { ...rateFrom(pass, n), failed: n - pass },
});
const eff = {
  costPerSuccessUsd: 0.5,
  turnsPerTask: 9,
  toolCallsPerTask: 20,
  medianWallSeconds: 70,
};
const card = (
  target: string,
  weeks: EvalWeek[],
  extra: Partial<EvalWeek> = {},
) => ({
  target,
  profile: target.startsWith("team:") ? "team" : "coder",
  dimensions: [
    "success",
    "rating",
    "policy",
    "efficiency",
    ...(target.startsWith("team:") ? ["collaboration"] : []),
  ],
  total: {
    week: "all",
    tasks: weeks.reduce((s, w) => s + w.tasks, 0),
    canceled: 2,
    success: { ...rateFrom(28, 34), failed: 6 },
    rating: {
      ...rateFrom(0, 0),
      good: 0,
      mixed: 0,
      bad: 0,
      auto: { good: 0, mixed: 0, bad: 0 },
    },
    policy: {
      ...rateFrom(2, 3),
      denials: 1,
      denialsPerTask: 0.3,
      timeouts: 0,
      stalls: 0,
      retries: 1,
    },
    efficiency: eff,
    collaboration: {
      subtasksPerTask: 2,
      meanDepth: 1.5,
      maxDepth: 2,
      reworkPerTask: 0.4,
      questionsPerTask: 0.1,
      approvalsPerTask: 0,
    },
    ...extra,
  },
  weeks,
  versions: [
    {
      sha: "abcdef0123456789",
      date: "2026-12-02T10:00:00Z",
      subject: "Tighten the prompt",
    },
  ],
});
const view = (scorecards: unknown[], errors: EvalScorecards["errors"] = []) =>
  JSON.stringify({ since: null, bucket: "week", scorecards, errors });
const serve = (body: string, status = 200) =>
  vi.stubGlobal("fetch", async () => new Response(body, { status }));

const weeks = [
  wk("2026-11-23", 10, 12),
  wk("2026-11-30", 2, 3),
  wk("2026-12-07", 14, 19),
];

describe("AgentEvals", () => {
  it("shows skeletons while it loads (check 18)", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    render(<AgentEvals target="builder" name="Builder" />);
    expect(
      screen
        .getByText("Loading evals…")
        .parentElement?.getAttribute("aria-busy"),
    ).toBe("true");
  });

  it("prints x of n and the interval on every tile, and the small ones as x of n (checks 3 and 4)", async () => {
    serve(view([card("builder", weeks)]));
    render(<AgentEvals target="builder" name="Builder" />);
    expect(
      await screen.findByText("28 of 34 · 66–92% · 2 canceled"),
    ).toBeTruthy();
    expect(screen.getByText("2 of 3")).toBeTruthy();
    expect(screen.getByText("No ratings yet (n 0)")).toBeTruthy();
    expect(screen.queryByText("67%")).toBeNull();
  });

  it("charts the weeks: n under each tick, a hollow point under 5 tasks, a 7-char sha (check 6)", async () => {
    serve(view([card("builder", weeks)]));
    const { container } = render(
      <AgentEvals target="builder" name="Builder" />,
    );
    await screen.findByText("Pass rate by week");
    expect(screen.getByText("n 12")).toBeTruthy();
    expect(container.querySelectorAll("circle.ev-point.hollow")).toHaveLength(
      1,
    );
    expect(container.querySelectorAll("circle.ev-point")).toHaveLength(3);
    expect(container.querySelector("line.ev-whisker")).toBeTruthy();
    expect(
      within(
        container.querySelector(".ev-chart svg") as unknown as HTMLElement,
      ).getByText("abcdef0"),
    ).toBeTruthy();
    expect(
      screen.getByRole("list", { name: "Versions" }).textContent,
    ).toContain("Tighten the prompt");
  });

  it("says when there are too few tasks to plot, with the counts (check 7)", async () => {
    serve(view([card("builder", [wk("2026-12-07", 2, 3)])]));
    render(<AgentEvals target="builder" name="Builder" />);
    expect(await screen.findByText(/Not enough tasks to plot/)).toBeTruthy();
    expect(screen.getByText(/So far: 3 tasks in 1 week/)).toBeTruthy();
  });

  it("tells no suite runs from a missing profile (check 11)", async () => {
    serve(view([card("builder", weeks)]));
    render(<AgentEvals target="builder" name="Builder" />);
    // The region shows "Loading suite run…" until its own fetch answers.
    const region = await screen.findByRole("region", {
      name: "Latest run per suite",
    });
    await waitFor(() =>
      expect(region.textContent).toContain(
        "No suite runs yet. Scores above come from Builder's real tasks.",
      ),
    );
    cleanup();
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response(
        view(
          [],
          [
            {
              file: "/home/amart/repo/agents/builder/agent.md",
              field: "eval_profile",
              problem: 'no profile "coder2" in evals/profiles',
            },
          ],
        ),
      );
    });
    render(<AgentEvals target="builder" name="Builder" />);
    const box = await screen.findByRole("status");
    expect(box.textContent).toContain(
      'Can\'t score Builder: profile "coder2" is missing.',
    );
    expect(box.textContent).toContain("agents/builder/agent.md");
    expect(box.textContent).not.toContain("/home/");
    const before = calls;
    fireEvent.click(within(box).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls).toBeGreaterThan(before));
    expect(screen.queryByText(/No suite runs yet/)).toBeNull();
  });

  it("shows a red box with Try again that recovers (check 18)", async () => {
    let ok = false;
    vi.stubGlobal("fetch", async () =>
      ok
        ? new Response(view([card("builder", weeks)]))
        : new Response(JSON.stringify({ error: "boom" }), { status: 500 }),
    );
    render(<AgentEvals target="builder" name="Builder" />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load evals: boom.");
    ok = true;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Pass rate by week")).toBeTruthy();
  });

  it("gives a team success, pass^k and Collaboration, per task (check 10)", async () => {
    serve(view([card("team:dev", weeks)]));
    render(<AgentEvals target="team:dev" name="Software development" />);
    expect(
      await screen.findByRole("region", { name: "Collaboration, per task" }),
    ).toBeTruthy();
    expect(screen.getByText("pass^k")).toBeTruthy();
    expect(screen.getByText("Subtasks")).toBeTruthy();
  });
});

describe("DimTile (check 5)", () => {
  const rate: EvalRate = rateFrom(12, 20);
  it("marks an uncalibrated judge: dashed, ~, chip, Label link", () => {
    const { container } = render(
      <DimTile
        dim="covers"
        label="Covers request"
        grader="judge"
        rate={rate}
        uncalibrated={{
          labels: 12,
          needed: 20,
          to: "/evals/labels?rubric=covers",
        }}
      />,
    );
    expect(container.querySelector(".ev-tile.uncalibrated")).toBeTruthy();
    expect(screen.getByText("uncalibrated").className).toContain("dashed");
    expect(screen.getByText("judge")).toBeTruthy();
    expect(
      container.querySelector(".ev-tile-value")?.textContent?.startsWith("~"),
    ).toBe(true);
    expect(
      screen.getByRole("link", { name: "Label" }).getAttribute("href"),
    ).toBe("/evals/labels?rubric=covers");
    expect(container.textContent).toContain("12 of 20 labels");
    expect(container.querySelector(".ev-ci")).toBeNull();
  });
});
