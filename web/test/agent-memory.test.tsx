// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentMemory } from "../src/components/AgentMemory.tsx";
import type { AgentDetails } from "../src/wire.ts";

type Memory = AgentDetails["memory"];
type Topic = Memory["role"][number];

const topic = (over: Partial<Topic>): Topic => ({
  name: "t",
  description: "",
  always: false,
  modified: "2026-11-20T09:00:00.000Z",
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

afterEach(cleanup);

describe("AgentMemory", () => {
  it("groups topics by role and project, with badges, note counts and dates", () => {
    render(<AgentMemory memory={memory} />);
    const section = screen.getByRole("region", { name: "Memory" });
    expect(
      screen.getByRole("heading", { name: "Memory", level: 3 }),
    ).toBeTruthy();
    expect(section.textContent).toContain(
      "Notes the agent saves with remember. Role notes apply in every project; project notes load only when it works on that repo.",
    );
    const groups = screen
      .getAllByRole("heading")
      .map((h) => h.textContent ?? "")
      .filter((t) => t !== "Memory");
    expect(groups[0]).toContain("Role");
    expect(groups[1]).toContain("my-app");
    expect(groups[1]).toContain("/work/my-app");
    expect(groups[2]).toContain("my-app-3f9a1c");
    expect(groups[2]).toContain("/other/my-app");

    const testing = topicOf("testing");
    const summary = testing.querySelector("summary") as HTMLElement;
    expect(summary.textContent).toContain("always");
    expect(summary.textContent).toContain("2 notes");
    expect(summary.textContent).toContain("2026");
    expect(
      topicOf("style").querySelector("summary")?.textContent,
    ).not.toContain("always");
    expect(topicOf("style").textContent).toContain("1 note");
  });

  it("opens a topic to show its description and notes", () => {
    render(<AgentMemory memory={memory} />);
    const testing = topicOf("testing");
    fireEvent.click(testing.querySelector("summary") as HTMLElement);
    expect(testing.open).toBe(true);
    expect(testing.textContent).toContain("How tests run here");
    const items = [...testing.querySelectorAll("li")].map(
      (li) => li.textContent,
    );
    expect(items).toEqual(["use pnpm", "run vitest"]);
  });

  it("marks the legacy topic read-only and says how to import it", () => {
    const legacy = topic({
      name: "legacy",
      always: true,
      readOnly: true,
      notes: ["old note"],
    });
    render(<AgentMemory memory={{ ...memory, role: [legacy] }} />);
    const el = topicOf("legacy");
    expect(el.textContent).toContain("read-only");
    expect(el.textContent).toContain(
      "From the old MEMORY.md. Run pnpm cli memory import to sort it into scopes.",
    );
  });

  it("says there are no notes yet, without the folder path", () => {
    render(
      <AgentMemory
        memory={{ dir: "/data/memory/lead", role: [], projects: [] }}
      />,
    );
    const p = screen.getByText(
      (_, el) =>
        el?.tagName === "P" &&
        el.textContent ===
          "No notes yet. The agent saves them with remember while it works.",
    );
    expect(p).toBeTruthy();
    const section = screen.getByRole("region", { name: "Memory" });
    expect(section.textContent).not.toContain("/data/memory/lead");
  });
});
