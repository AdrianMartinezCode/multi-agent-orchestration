import { describe, expect, it } from "vitest";
import { cellText, hideMarkers, soulBody } from "../src/definition.ts";

describe("cellText", () => {
  it("joins plain lists and shows a dash for an empty one", () => {
    expect(cellText(["a", "b"])).toBe("a, b");
    expect(cellText([])).toBe("—");
  });

  it("names subagents and skills instead of [object Object]", () => {
    expect(
      cellText([
        { name: "research-worker", description: "reads", prompt: "p" },
        { name: "citation-checker", description: "checks", prompt: "p" },
      ]),
    ).toBe("research-worker, citation-checker");
  });

  it("shows capabilities with their options", () => {
    expect(
      cellText([
        { name: "browser", options: null },
        { name: "shell", options: { timeout: 30, hosts: ["a", "b"] } },
      ]),
    ).toBe("browser, shell (timeout: 30, hosts: a, b)");
    expect(cellText([{ name: "browser", options: {} }])).toBe("browser");
    expect(
      cellText([
        {
          name: "browser",
          options: { origins: [], blockedOrigins: [], headless: true },
        },
      ]),
    ).toBe("browser (headless: true)");
  });

  it("prints scalars and other objects readably", () => {
    expect(cellText(false)).toBe("false");
    expect(cellText(3)).toBe("3");
    expect(cellText({ a: 1 })).toBe('{"a":1}');
  });
});

describe("hideMarkers", () => {
  it("drops HTML comment markers such as msg tags", () => {
    expect(hideMarkers("- likes tests <!-- msg:abc123 -->\n- two\n")).toBe(
      "- likes tests\n- two\n",
    );
  });
});

describe("soulBody", () => {
  it("drops the soul's title line", () => {
    expect(soulBody("# Soul: Coder\n\n**Stance.** Plain.")).toBe(
      "**Stance.** Plain.",
    );
    expect(soulBody("**Voice.** Short.")).toBe("**Voice.** Short.");
  });
});
