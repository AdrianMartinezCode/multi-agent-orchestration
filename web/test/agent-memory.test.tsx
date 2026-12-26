// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentMemory } from "../src/components/AgentMemory.tsx";
import { OpenRouteContext } from "../src/hooks/openRoute.ts";
import type { AgentDetails } from "../src/wire.ts";
import { day, full, short } from "./memory-fixtures.ts";

type Memory = AgentDetails["memory"];
type Topic = Memory["role"][number];

const topic = (over: Partial<Topic>): Topic => ({
  name: "t",
  description: "",
  always: false,
  modified: day(1),
  readOnly: false,
  notes: [],
  ...over,
});

const memory: Memory = {
  dir: "/data/memory/builder",
  role: [
    topic({
      name: "testing",
      description: "How tests run here",
      always: true,
      notes: ["use pnpm", "run vitest"],
      modified: day(14),
    }),
    topic({ name: "style", description: "Code style", notes: ["short"] }),
  ],
  projects: [
    {
      key: "my-app",
      path: "/work/my-app",
      topics: [topic({ name: "build", notes: ["tsc first"] })],
    },
    {
      key: "my-app-3f9a1c",
      path: "/other/my-app",
      topics: [topic({ name: "deploy", notes: ["staging"] })],
    },
  ],
};

const topicOf = (name: string) =>
  screen.getByText(name).closest("details") as HTMLDetailsElement;
const show = (m: Memory = memory) =>
  render(<AgentMemory memory={m} agent="builder" />);

afterEach(cleanup);

describe("AgentMemory repo names", () => {
  it("tells apart two repos with the same folder name", () => {
    show();
    const row = (name: string) =>
      topicOf(name).querySelector("summary")?.textContent;
    expect(row("build")).toContain("work/my-app");
    expect(row("deploy")).toContain("other/my-app");
  });
});

describe("AgentMemory forks", () => {
  it("shows the fork chip on the rows of a fork's project only", () => {
    show();
    const chips = (name: string) =>
      [...topicOf(name).querySelectorAll("summary .chip.fork")].map(
        (c) => c.textContent,
      );
    expect(chips("deploy")).toEqual(["fork"]);
    expect(chips("build")).toEqual([]);
    expect(chips("testing")).toEqual([]);
  });
});

describe("AgentMemory", () => {
  it("is a white card with the Memory label, a total and a link to the Memory view", () => {
    show();
    const section = screen.getByRole("region", { name: "Memory" });
    expect(section.classList.contains("card")).toBe(true);
    expect(
      screen.getByRole("heading", { name: "Memory", level: 3 }),
    ).toBeTruthy();
    expect(section.textContent).toContain(
      `5 notes in 4 topics · ${full(day(14))}`,
    );
    const link = screen.getByRole("link", { name: "Open in Memory ›" });
    expect(link.getAttribute("href")).toBe("/memory?agent=builder");
  });

  it("opens the Memory view with the page's own navigation", () => {
    const open = vi.fn();
    render(
      <OpenRouteContext.Provider value={open}>
        <AgentMemory memory={memory} agent="builder" />
      </OpenRouteContext.Provider>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Open in Memory ›" }));
    expect(open).toHaveBeenCalledWith({
      view: "memory",
      id: null,
      query: { agent: "builder" },
    });
  });

  it("shows each topic as a row with a marker, a scoped preview, the count and a short date", () => {
    show();
    const summary = topicOf("testing").querySelector("summary") as HTMLElement;
    expect(summary.querySelector(".mt-chev")).toBeTruthy();
    expect(summary.querySelector(".mt-preview")?.textContent).toBe(
      "Role · use pnpm",
    );
    expect(summary.textContent).toContain(`2 notes · ${short(day(14))}`);
    const chip = summary.querySelector(".chip") as HTMLElement;
    expect(chip.textContent).toBe("always loaded");
    expect(topicOf("style").querySelector("summary .chip")).toBeNull();
  });

  it("names a project's scope by its folder, not by its hashed key", () => {
    show();
    expect(topicOf("build").querySelector(".mt-preview")?.textContent).toBe(
      "work/my-app · tsc first",
    );
    expect(topicOf("deploy").querySelector(".mt-preview")?.textContent).toBe(
      "other/my-app · staging",
    );
    expect(
      screen.getByRole("region", { name: "Memory" }).textContent,
    ).not.toContain("3f9a1c");
  });

  it("opens a topic to show its description and notes", () => {
    show();
    const testing = topicOf("testing");
    testing.open = true;
    expect(testing.textContent).toContain("How tests run here");
    expect(
      [...testing.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["use pnpm", "run vitest"]);
  });

  it("marks the legacy topic read-only and says how to import it", () => {
    const legacy = topic({
      name: "legacy",
      always: true,
      readOnly: true,
      notes: ["old note"],
    });
    show({ ...memory, role: [legacy] });
    const el = topicOf("legacy");
    expect(el.textContent).toContain("read-only");
    expect(el.textContent).toContain(
      "From the old MEMORY.md. Run pnpm cli memory import to sort it into scopes.",
    );
  });

  it("says there are no notes yet, without the folder path or a link", () => {
    show({ dir: "/data/memory/lead", role: [], projects: [] });
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent ===
            "No notes yet. The agent saves them with remember while it works.",
      ),
    ).toBeTruthy();
    const section = screen.getByRole("region", { name: "Memory" });
    expect(section.textContent).not.toContain("/data/memory/lead");
    expect(screen.queryByRole("link", { name: "Open in Memory ›" })).toBeNull();
  });
});
