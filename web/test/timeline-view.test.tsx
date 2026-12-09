// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TimelineView } from "../src/components/TimelineView.tsx";

afterEach(cleanup);

describe("TimelineView", () => {
  it("says there are no turns yet", () => {
    render(<TimelineView timeline={{ lanes: [], from: 0, to: 0 }} />);
    expect(screen.getByText("No turns yet.")).toBeTruthy();
  });

  it("draws a lane per agent with turn bars and a waiting gap", () => {
    const { container } = render(
      <TimelineView
        timeline={{
          from: 0,
          to: 100,
          lanes: [
            {
              agent: "lead",
              bars: [{ start: 0, end: 40 }],
              waits: [{ start: 40, end: 100 }],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("lead")).toBeTruthy();
    expect(container.querySelectorAll(".tl-bar")).toHaveLength(1);
    expect(container.querySelector(".tl-wait")).toBeTruthy();
    expect(screen.getByText(/waiting for you/)).toBeTruthy();
  });

  it("shows a time scale with the start and end clock times", () => {
    const from = Date.parse("2026-12-01T10:00:00.000Z");
    const { container } = render(
      <TimelineView
        timeline={{
          from,
          to: from + 10 * 60_000,
          lanes: [
            {
              agent: "lead",
              bars: [{ start: from, end: from + 60_000 }],
              waits: [],
            },
          ],
        }}
      />,
    );
    const spans = container.querySelectorAll(".tl-scale span");
    expect(spans).toHaveLength(2);
    for (const s of spans) expect(s.textContent).toMatch(/\d{1,2}:\d{2}/);
    expect(spans[0]?.textContent).not.toBe(spans[1]?.textContent);
  });

  it("writes the scale in 24-hour time, as messages do", () => {
    const from = Date.parse("2026-12-01T15:07:09.000Z");
    const { container } = render(
      <TimelineView
        timeline={{
          from,
          to: from + 3_600_000,
          lanes: [
            {
              agent: "lead",
              bars: [{ start: from, end: from + 60_000 }],
              waits: [],
            },
          ],
        }}
      />,
    );
    for (const s of container.querySelectorAll(".tl-scale span")) {
      expect(s.textContent).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    }
  });

  it("has no time scale without lanes", () => {
    const { container } = render(
      <TimelineView timeline={{ lanes: [], from: 0, to: 0 }} />,
    );
    expect(container.querySelector(".tl-scale")).toBeNull();
  });

  it("clips a bar that ends after the timeline to the track", () => {
    const { container } = render(
      <TimelineView
        timeline={{
          from: 0,
          to: 100,
          lanes: [
            {
              agent: "lead",
              bars: [{ start: 60, end: 150 }],
              waits: [],
            },
          ],
        }}
      />,
    );
    const bar = container.querySelector<HTMLElement>(".tl-bar");
    const left = Number.parseFloat(bar?.style.left ?? "");
    const width = Number.parseFloat(bar?.style.width ?? "");
    expect(left).toBeCloseTo(60);
    expect(left + width).toBeLessThanOrEqual(100);
  });
});
