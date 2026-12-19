// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeatTable } from "../src/components/evals/HeatTable.tsx";
import { ParetoPlot } from "../src/components/evals/ParetoPlot.tsx";
import { RateChart } from "../src/components/evals/RateChart.tsx";
import type { EvalWeek } from "../src/evals.ts";
import { costTicks, labelledMarks, placeLabels } from "../src/evals-view.ts";

afterEach(cleanup);

describe("costTicks", () => {
  it("starts at 0 and steps by 1, 2 or 5 × 10^k, at most six ticks", () => {
    expect(costTicks(0.9)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(costTicks(4)).toEqual([0, 1, 2, 3, 4]);
    expect(costTicks(30)).toEqual([0, 10, 20, 30]);
    expect(costTicks(0)).toEqual([0]);
  });
});

describe("labelledMarks", () => {
  it("prints a sha only when it is a gap past the last printed one", () => {
    expect(labelledMarks([0, 10, 20, 100, 105, 170], 56)).toEqual([
      true,
      false,
      false,
      true,
      false,
      true,
    ]);
  });
  it("does not depend on the order of the markers", () => {
    expect(labelledMarks([100, 0, 10], 56)).toEqual([true, true, false]);
  });
});

describe("placeLabels", () => {
  const bounds = { left: -40, right: 560, top: -16, bottom: 224 };
  it("puts a label right of its point when nothing is in the way", () => {
    const [p] = placeLabels([{ x: 100, y: 100, text: "Builder" }], bounds);
    expect(p).toEqual({ x: 109, y: 100, anchor: "start" });
  });
  it("moves a label that a neighbour point would cover", () => {
    // The second point sits on the first label's right side.
    const [a] = placeLabels(
      [
        { x: 100, y: 100, text: "Verifier" },
        { x: 120, y: 100, text: "Architect" },
      ],
      bounds,
    );
    expect(a?.anchor === "start" && a.y === 100).toBe(false);
  });
  it("never lets two labels overlap", () => {
    const boxes = [
      { x: 100, y: 100, text: "Verifier" },
      { x: 112, y: 104, text: "Architect" },
      { x: 108, y: 96, text: "Reviewer" },
    ];
    const placed = placeLabels(boxes, bounds);
    const rect = (i: number) => {
      const w = (boxes[i]?.text.length ?? 0) * 6.8;
      const p = placed[i] as (typeof placed)[number];
      const l =
        p.anchor === "start" ? p.x : p.anchor === "end" ? p.x - w : p.x - w / 2;
      return { l, r: l + w, t: p.y - 6.5, b: p.y + 6.5 };
    };
    for (const [i, j] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      const a = rect(i);
      const b = rect(j);
      expect(
        a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b,
        `${i}/${j}`,
      ).toBe(false);
    }
  });
  it("keeps a label inside the bounds", () => {
    const [p] = placeLabels([{ x: 540, y: 100, text: "Verifier" }], bounds);
    expect(p?.anchor).not.toBe("start");
  });
});

describe("ParetoPlot", () => {
  const dots = [
    { target: "verifier", cost: 0.5, rate: 0.9, frontier: true },
    { target: "architect", cost: 0.55, rate: 0.9, frontier: false },
  ];
  const view = (onOpen = vi.fn()) =>
    render(
      <ParetoPlot
        dots={dots}
        seriesOf={() => 0}
        nameOf={(a) => a}
        onOpen={onOpen}
      />,
    );
  it("prints cost ticks on the x axis", () => {
    const { container } = view();
    const ticks = [...container.querySelectorAll("text.ev-tick")].map(
      (t) => t.textContent,
    );
    expect(ticks).toContain("$0");
    expect(ticks.some((t) => /^\$0\.\d/.test(t ?? ""))).toBe(true);
  });
  it("makes every point focusable with a text alternative", () => {
    const { container } = view();
    const points = [...container.querySelectorAll("a.ev-dot")];
    expect(points).toHaveLength(2);
    for (const a of points) expect(a.getAttribute("tabindex")).toBe("0");
    expect(points[0]?.getAttribute("aria-label")).toBe(
      "verifier: 90% success, $0.50 per success",
    );
  });
});

describe("RateChart version markers", () => {
  const weeks: EvalWeek[] = ["2026-11-02", "2026-11-09", "2026-11-16"].map(
    (week) => ({
      week,
      tasks: 6,
      canceled: 0,
      success: { rate: 0.8, low: 0.5, high: 0.95, n: 6, pass: 5, failed: 1 },
    }),
  ) as EvalWeek[];
  it("prints one sha per gap but draws every marker and lists them all", () => {
    const versions = ["aaaaaaa1", "bbbbbbb2", "ccccccc3", "ddddddd4"].map(
      (sha, i) => ({
        sha,
        date: `2026-11-1${i}T00:00:00Z`,
        subject: `change ${i}`,
      }),
    );
    const { container } = render(
      <RateChart weeks={weeks} dim="success" versions={versions as never} />,
    );
    expect(container.querySelectorAll("line.ev-version")).toHaveLength(4);
    const printed = [...container.querySelectorAll("text.mono")].map(
      (t) => t.textContent,
    );
    expect(printed.length).toBeGreaterThan(0);
    expect(printed.length).toBeLessThan(4);
    expect(container.querySelectorAll(".ev-versions li")).toHaveLength(4);
  });
});

describe("HeatTable row click", () => {
  const rows = [
    {
      target: "builder",
      name: "Builder",
      card: {
        target: "builder",
        dimensions: ["success"],
        total: {
          success: {
            rate: 0.9,
            low: 0.6,
            high: 0.99,
            n: 10,
            pass: 9,
            failed: 1,
          },
        },
        weeks: [],
      } as never,
    },
  ];
  it("opens the agent from a click on a number cell, once from the name link", () => {
    const onOpen = vi.fn();
    render(<HeatTable rows={rows} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("n 10"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith({
      view: "agents",
      id: "builder",
      query: { tab: "evals" },
    });
    fireEvent.click(screen.getByRole("link", { name: "Builder" }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
