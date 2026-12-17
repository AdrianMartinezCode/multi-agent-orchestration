// The evaluator's browser check found three blocking problems (workflows layout,
// message box width, metrics cost); these guard each one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summaryCells } from "../src/components/MetricsSummary.tsx";
import type { MetricsCells } from "../src/wire.ts";

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const read = (name: string) =>
  strip(readFileSync(join(process.cwd(), "web/src/styles", name), "utf8"));
/** The declarations of the rule whose selector list is exactly `selector`. */
const rules = (css: string, selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? "").trim() === selector)
    .map((m) => m[2] ?? "");

describe("the Workflows view's page area", () => {
  it("is one column at desktop, like Agents, Tasks, Metrics and Database", () => {
    const shell = read("shell.css");
    const group = shell.match(/(\.app\.view-[^{]+)\{[^}]*minmax\(0, 1fr\)/);
    const selectors = (group?.[1] ?? "").split(",").map((s) => s.trim());
    expect(selectors).toContain(".app.view-workflows .stage");
  });

  it("is not narrowed to the thread list's column between 700 and 1099 px", () => {
    // `.app.view-workflows .stage` out-ranks the plain `.stage` of responsive.css.
    const shell = read("shell.css");
    expect(shell).toContain(".app.view-workflows .stage");
    expect(read("responsive.css")).not.toMatch(/view-workflows/);
  });
});

describe("the Memory view's page area", () => {
  it("is one column at every width, so the list and detail share the whole stage", () => {
    const shell = read("shell.css");
    const group = shell.match(/(\.app\.view-[^{]+)\{[^}]*minmax\(0, 1fr\)/);
    const selectors = (group?.[1] ?? "").split(",").map((s) => s.trim());
    expect(selectors).toContain(".app.view-memory .stage");
    expect(read("responsive.css")).not.toMatch(/view-memory/);
  });

  it("wraps a topic row's chips onto their own line, away from the marker", () => {
    const css = read("memory.css");
    expect(rules(css, ".mt-chips").join("\n")).toMatch(/flex-wrap:\s*wrap/);
    const narrow = css.slice(css.indexOf("@media (max-width: 699px)"));
    expect(narrow).toMatch(/\.mt-chips\s*\{[^}]*grid-column:\s*2 \/ -1/);
    expect(narrow).toMatch(/minmax\(12ch, 1fr\)/);
  });
});

describe("the message box", () => {
  it("caps the recipient select at every width, not only below 1100 px", () => {
    const base = rules(read("thread.css"), ".to").join("\n");
    expect(base).toMatch(/max-width:\s*\d+px/);
    expect(base).toMatch(/min-width:\s*0/);
  });
});

const cells = (over: Partial<MetricsCells> = {}): MetricsCells => ({
  costUsd: 2.85,
  turns: 14,
  agents: 3,
  failedTurns: 0,
  attempts: 14,
  fallbacks: 0,
  tokens: { in: 1000, cached: 0, out: 100 },
  durationMs: { p50: 1000, p95: 2000 },
  ...over,
});

describe("the metrics Cost cell", () => {
  const cost = (s: MetricsCells, rows?: number[]) =>
    summaryCells(s, rows).find((c) => c.label === "Cost");

  it("explains the part of the summary the turns do not carry", () => {
    const c = cost(cells(), [0.2, 0.16]);
    expect(c?.value).toBe("$2.85");
    expect(c?.sub).toBe("includes $2.49 task spend not in the turns below");
  });

  it("says nothing when the rows add up to the summary", () => {
    expect(cost(cells({ costUsd: 0.36 }), [0.2, 0.16])?.sub).toBeUndefined();
  });

  it("says nothing without the rows, and ignores rounding noise", () => {
    expect(cost(cells())?.sub).toBeUndefined();
    expect(cost(cells({ costUsd: 0.361 }), [0.2, 0.16])?.sub).toBeUndefined();
  });
});
