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
});
