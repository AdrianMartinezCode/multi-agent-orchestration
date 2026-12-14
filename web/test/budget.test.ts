import { describe, expect, it } from "vitest";
import { meter } from "../src/budget.ts";

describe("meter", () => {
  it("has nothing to show without a limit", () => {
    expect(meter(0.5, undefined)).toBeNull();
    expect(meter(0.5, 0)).toBeNull();
  });

  it("reads spent of max as a percentage", () => {
    expect(meter(0.25, 1)).toEqual({
      pct: 25,
      near: false,
      over: false,
      text: "$0.25 of $1.00",
    });
  });

  it("says over budget, not near limit, once spend passes the limit", () => {
    const m = meter(1.2, 1);
    expect(m?.over).toBe(true);
    expect(m?.text).toBe("$1.20 of $1.00 · over budget");
    expect(m?.text).not.toContain("near limit");
    expect(meter(1, 1)?.over).toBe(false);
    expect(meter(1, 1)?.text).toBe("$1.00 of $1.00 · near limit");
  });

  it("is near the limit from 80 percent", () => {
    expect(meter(0.79, 1)?.near).toBe(false);
    expect(meter(0.8, 1)?.near).toBe(true);
    expect(meter(0.8, 1)?.text).toBe("$0.80 of $1.00 · near limit");
  });

  it("caps the bar at 100 percent when over budget", () => {
    expect(meter(2, 1)?.pct).toBe(100);
  });
});
