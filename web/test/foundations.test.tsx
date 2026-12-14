// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { threadGraph } from "../../src/core/app/queries/graph.ts";
import { FlowTree } from "../src/components/FlowTree.tsx";
import { TasksView } from "../src/components/TasksView.tsx";

vi.mock("../src/api.ts", () => ({
  api: { tasks: () => Promise.resolve([]) },
}));

afterEach(cleanup);

const stylesDir = join(process.cwd(), "web/src/styles");
const sheets = readdirSync(stylesDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => ({ name: f, css: readFileSync(join(stylesDir, f), "utf8") }));

describe("type scale", () => {
  it("has no font size under 12 px in any stylesheet", () => {
    const small: string[] = [];
    for (const { name, css } of sheets) {
      for (const m of css.matchAll(/font-size:\s*([\d.]+)(px|rem)/g)) {
        const px = Number(m[1]) * (m[2] === "rem" ? 16 : 1);
        if (px < 12) small.push(`${name}: ${m[0]}`);
      }
    }
    expect(small).toEqual([]);
  });

  it("defines the spacing, type and rail tokens", () => {
    const tokens = sheets.find((s) => s.name === "tokens.css")?.css ?? "";
    for (const name of [
      "--s-1: 4px",
      "--s-2: 8px",
      "--s-3: 12px",
      "--s-4: 16px",
      "--s-5: 24px",
      "--s-6: 32px",
      "--t-xs: 12px",
      "--t-sm: 13px",
      "--t-md: 14px",
      "--t-lg: 16px",
      "--t-xl: 20px",
      "--rail: #ebebe6",
      "--rail: #1a1a18",
    ]) {
      expect(tokens).toContain(name);
    }
  });
});

describe("Tasks with nothing selected", () => {
  it("tells what the pane will show", () => {
    render(
      <TasksView
        agents={[]}
        teams={[]}
        tasks={[]}
        onReload={() => Promise.resolve()}
        selected={null}
        onSelect={() => {}}
        onThread={() => {}}
        onError={() => {}}
      />,
    );
    expect(
      screen.getByText("Select a task to see its steps, cost and messages."),
    ).toBeTruthy();
  });
});

describe("Flow details button", () => {
  it("is a labelled Details button with a chevron, not a bare letter (design step 6)", () => {
    const g = threadGraph("t1", [
      {
        id: "m1",
        thread: "t1",
        from: "human",
        to: "lead",
        kind: "tell",
        body: "hi",
        hops: 0,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
    if (!g) throw new Error("no graph");
    const { container } = render(
      <FlowTree
        graph={{ ...g, subagents: [] }}
        states={{}}
        selected={null}
        selectedSubagent={null}
        onSelect={() => {}}
        onSubagent={() => {}}
        onDetails={() => {}}
      />,
    );
    const button = screen.getByRole("button", { name: "Details of lead" });
    expect(button.textContent?.trim()).toBe("Details");
    expect(button.querySelector("svg")).toBeTruthy();
    expect(container.querySelector("svg[aria-hidden='true']")).toBeTruthy();
  });
});
