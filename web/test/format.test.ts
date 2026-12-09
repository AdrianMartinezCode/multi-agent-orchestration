import { describe, expect, it } from "vitest";
import { ago, clock, money, shortenPaths, shortPath } from "../src/format.ts";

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

describe("clock", () => {
  it("shows the local time in 24 hours", () => {
    const iso = "2026-12-01T15:04:05.000Z";
    expect(clock(iso)).toBe(
      new Date(iso).toLocaleTimeString([], { hour12: false }),
    );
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
