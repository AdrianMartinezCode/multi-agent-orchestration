// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentDetails } from "../src/components/AgentDetails.tsx";
import { Tabs } from "../src/components/evals/Tabs.tsx";

afterEach(cleanup);

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "activity", label: "Activity", count: 3 },
  { id: "memory", label: "Memory" },
];

function Harness({ onPick }: { onPick?: (id: string) => void }) {
  const [id, setId] = useState("overview");
  return (
    <Tabs
      label="Agent sections"
      tabs={TABS}
      selected={id}
      onSelect={(next) => {
        setId(next);
        onPick?.(next);
      }}
    />
  );
}

describe("Tabs", () => {
  it("has a tablist of tabs with aria-selected and a count", () => {
    render(<Harness />);
    expect(
      screen.getByRole("tablist", { name: "Agent sections" }),
    ).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Overview",
      "Activity3",
      "Memory",
    ]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
    ]);
  });

  it("keeps one tab in the tab order (roving tabindex)", () => {
    render(<Harness />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
    ]);
  });

  it("moves with the arrow keys, wraps, and jumps with Home and End", () => {
    const pick = vi.fn();
    render(<Harness onPick={pick} />);
    const at = () =>
      screen
        .getAllByRole("tab")
        .findIndex((t) => t.getAttribute("aria-selected") === "true");
    const first = screen.getAllByRole("tab")[0] as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(at()).toBe(1);
    expect(document.activeElement).toBe(screen.getAllByRole("tab")[1]);
    fireEvent.keyDown(document.activeElement as Element, { key: "End" });
    expect(at()).toBe(2);
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowRight" });
    expect(at()).toBe(0);
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(at()).toBe(2);
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(at()).toBe(0);
    expect(pick).toHaveBeenLastCalledWith("overview");
    expect(screen.getAllByRole("tab")[0]?.getAttribute("tabindex")).toBe("0");
  });
});

describe("the drawer's tabs (step 1)", () => {
  it("shows Overview, Activity and Memory in the head, with ?tab= going out", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: "no agent" }), { status: 404 }),
    );
    const onTab = vi.fn();
    render(<AgentDetails id="coder" onClose={() => {}} onTab={onTab} />);
    const dialog = await screen.findByRole("dialog");
    const tabs = dialog.querySelectorAll("[role=tab]");
    expect([...tabs].map((t) => t.firstChild?.textContent)).toEqual([
      "Overview",
      "Activity",
      "Memory",
      "Evals",
    ]);
    // The tabs sit in the head, which does not scroll with the body.
    expect(dialog.querySelector(".drawer-head [role=tablist]")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Memory/ }));
    expect(onTab).toHaveBeenCalledWith("memory");
    vi.unstubAllGlobals();
  });

  it("opens on the tab the address names", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: "no agent" }), { status: 404 }),
    );
    render(
      <AgentDetails
        id="coder"
        tab="memory"
        onClose={() => {}}
        onTab={() => {}}
      />,
    );
    const tab = await screen.findByRole("tab", { name: /Memory/ });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    vi.unstubAllGlobals();
  });
});

describe("the evals style sheet (check 19)", () => {
  const read = (f: string) =>
    readFileSync(join(process.cwd(), "web/src/styles", f), "utf8");

  it("defines the ev tokens in light and dark", () => {
    const tokens = read("tokens.css");
    const dark = tokens.slice(tokens.indexOf("prefers-color-scheme: dark"));
    for (const name of [
      "--ev-heat-1",
      "--ev-heat-2",
      "--ev-heat-3",
      "--ev-heat-4",
      "--ev-heat-5",
      "--ev-heat-ink-5",
      "--ev-none",
      "--ev-s1",
      "--ev-s2",
      "--ev-s3",
      "--ev-s4",
    ]) {
      expect(tokens, name).toContain(`${name}:`);
      expect(dark, `${name} in dark`).toContain(`${name}:`);
    }
  });

  const rule = (css: string, selector: string) =>
    css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("}")
      .map((r) => r.split("{"))
      .filter(([s]) => (s ?? "").split(",").some((x) => x.trim() === selector))
      .map(([, body]) => body ?? "")
      .join(";");

  it("gives the sub-tab row a real minimum height inside the fixed-height grid (S4)", () => {
    // overflow-x:auto makes the grid item's automatic minimum 0, and Chromium does not
    // resolve min-content for it, so the row needs a length (jsdom cannot lay it out).
    expect(rule(read("evals.css"), ".ev-subtabs")).toMatch(
      /min-height:\s*\d+px/,
    );
    expect(rule(read("evals.css"), ".ev-subtabs")).toMatch(
      /overflow-x:\s*auto/,
    );
  });

  it("lets a team row keep the heat fill: only its name cell takes the sunk tint (S3)", () => {
    const css = read("evals.css");
    expect(rule(css, ".ev-team-row td")).toBe("");
    // The sticky name cell rule `.mx-table tbody th[scope="row"]` (0,2,2) sets the surface
    // fill, so the team tint must out-rank it: (0,3,2) here.
    expect(rule(css, '.ev-heat tbody .ev-team-row th[scope="row"]')).toMatch(
      /background:\s*var\(--sunk\)/,
    );
    expect(css).not.toMatch(/\.ev-team-row[^{]*\btd\b/);
  });

  it("hard-codes no colour outside tokens.css and prefixes every class with ev-", () => {
    const css = read("evals.css");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    const own = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // Every selector of every rule names an ev- class (`.ev-chip.dashed`, `.ev-bar .mx-range`).
    const selectors = [...own.matchAll(/(?:^|})\s*([^{}@]+)\{/g)].flatMap((m) =>
      (m[1] ?? "").split(",").map((s) => s.trim()),
    );
    expect(selectors.length).toBeGreaterThan(10);
    expect(selectors.filter((s) => s && !/\.ev-/.test(s))).toEqual([]);
  });
});
