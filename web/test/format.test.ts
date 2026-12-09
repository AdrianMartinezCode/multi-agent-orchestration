import { describe, expect, it } from "vitest";
import {
  ago,
  clock,
  elapsed,
  money,
  shortenPaths,
  shortPath,
  stamp,
  when,
} from "../src/format.ts";

describe("money", () => {
  it("shows dollars with two decimals", () => {
    expect(money(0.5)).toBe("$0.50");
    expect(money(14)).toBe("$14.00");
  });
});

describe("ago", () => {
  const iso = "2026-12-01T10:00:00.000Z";
  const at = (ms: number) => new Date(Date.parse(iso) + ms);

  it("says just now under a minute", () => {
    expect(ago(iso, at(30_000))).toBe("just now");
  });

  it("counts minutes and hours", () => {
    expect(ago(iso, at(5 * 60_000))).toBe("5 min ago");
    expect(ago(iso, at(3 * 3_600_000))).toBe("3 h ago");
  });

  it("falls back to the local date from a day on", () => {
    expect(ago(iso, at(2 * 86_400_000))).toBe(
      new Date(iso).toLocaleDateString(),
    );
  });
});

describe("elapsed", () => {
  const iso = "2026-12-01T10:00:00.000Z";
  const at = (ms: number) => Date.parse(iso) + ms;

  it("counts seconds under a minute", () => {
    expect(elapsed(iso, at(40_000))).toBe("40s");
    expect(elapsed(iso, at(0))).toBe("0s");
  });

  it("counts minutes under an hour, rounding down", () => {
    expect(elapsed(iso, at(60_000))).toBe("1m");
    expect(elapsed(iso, at(5 * 60_000 + 59_000))).toBe("5m");
  });

  it("counts hours under a day, rounding down", () => {
    expect(elapsed(iso, at(3_600_000))).toBe("1h");
    expect(elapsed(iso, at(3 * 3_600_000 + 1_000))).toBe("3h");
  });

  it("counts days from a day on", () => {
    expect(elapsed(iso, at(86_400_000))).toBe("1d");
    expect(elapsed(iso, at(2 * 86_400_000 + 3_600_000))).toBe("2d");
  });

  it("is 0s for a time in the future", () => {
    expect(elapsed(iso, at(-5_000))).toBe("0s");
  });
});

describe("clock", () => {
  it("shows the local time as HH:MM:SS in 24 hours", () => {
    expect(clock(new Date(2026, 11, 8, 13, 14, 38).toISOString())).toBe(
      "13:14:38",
    );
  });

  it("pads single digits and shows midnight as 00", () => {
    expect(clock(new Date(2026, 11, 8, 0, 0, 5).toISOString())).toBe(
      "00:00:05",
    );
  });

  it("takes a timestamp in milliseconds too", () => {
    expect(clock(new Date(2026, 11, 8, 9, 3, 7).getTime())).toBe("09:03:07");
  });
});

describe("stamp", () => {
  it("shows month, day and 24-hour minutes", () => {
    expect(stamp(new Date(2026, 11, 8, 18, 40, 59).toISOString())).toBe(
      "Dec 8, 18:40",
    );
  });

  it("keeps midnight at 00:00 and does not pad the day", () => {
    expect(stamp(new Date(2026, 0, 3, 0, 0, 0).toISOString())).toBe(
      "Jan 3, 00:00",
    );
  });
});

describe("when", () => {
  const now = new Date(2026, 11, 8, 20, 0, 0);

  it("is the clock for a time today", () => {
    const at = new Date(2026, 11, 8, 0, 0, 1).toISOString();
    expect(when(at, now)).toBe("00:00:01");
  });

  it("is the stamp for another day, even a minute before midnight", () => {
    const at = new Date(2026, 11, 7, 23, 59, 59).toISOString();
    expect(when(at, now)).toBe("Dec 7, 23:59");
  });
});

describe("shortPath", () => {
  it("keeps the last two segments of a long path", () => {
    expect(shortPath("/home/amart/dev/sandbox/ws")).toBe("…/sandbox/ws");
  });

  it("leaves two segments or fewer unchanged", () => {
    expect(shortPath("a/b")).toBe("a/b");
  });
});

describe("shortenPaths", () => {
  it("shortens absolute paths inside text and leaves the rest", () => {
    expect(
      shortenPaths("workspace /home/amart/x/y/z is not a git repository"),
    ).toBe("workspace …/y/z is not a git repository");
  });
});
