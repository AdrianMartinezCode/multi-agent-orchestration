// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowTree } from "../src/components/FlowTree.tsx";
import type { ThreadGraph } from "../src/wire.ts";

afterEach(cleanup);

const graph: ThreadGraph = {
  thread: "t1",
  root: "human",
  nodes: [],
  edges: [
    { from: "human", to: "ui-lead", subconversation: null },
    { from: "human", to: "researcher", subconversation: null },
  ],
  subconversations: [
    {
      id: "ui-designer~ui-lead",
      a: "ui-designer",
      b: "ui-lead",
      opener: "ui-lead",
      parent: "human",
      count: 3,
      first: "",
      last: "",
    },
  ],
  subagents: [],
};

const tree = (
  states: Record<string, string>,
  onDetails: (agent: string) => void = () => {},
) =>
  render(
    <FlowTree
      graph={graph}
      states={states}
      selected={null}
      selectedSubagent={null}
      onSelect={() => {}}
      onSubagent={() => {}}
      onDetails={onDetails}
    />,
  );

describe("FlowTree (design step 6, checks 20 and 21)", () => {
  it("writes each agent's name in full", () => {
    tree({});
    for (const name of ["ui-lead", "researcher", "ui-designer"]) {
      expect(screen.getByText(name, { selector: ".name" }).textContent).toBe(
        name,
      );
    }
  });

  it("lets a name wrap instead of ending in an ellipsis", () => {
    tree({});
    const name = screen.getByText("researcher", { selector: ".name" });
    // The stylesheet decides; the markup must not force one line.
    expect(name.getAttribute("style")).toBeNull();
    expect(name.className).toBe("name");
  });

  it("shows a state word on every row, idle included", () => {
    tree({ "ui-lead": "thinking", researcher: "waiting" });
    const rows = screen
      .getAllByRole("button")
      .filter((b) => b.classList.contains("flow-row"));
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.querySelector(".status")?.textContent).toMatch(/\w/);
    }
    const word = (agent: string) =>
      screen
        .getByText(agent, { selector: ".name" })
        .closest(".flow-row")
        ?.querySelector(".status")?.textContent;
    expect(word("ui-lead")).toBe("thinking");
    expect(word("researcher")).toBe("needs you");
    expect(word("ui-designer")).toBe("idle");
  });

  it("opens an agent's details from a button labelled Details", () => {
    const onDetails = vi.fn();
    tree({}, onDetails);
    const buttons = screen.getAllByRole("button", { name: /^Details/ });
    expect(buttons).toHaveLength(3);
    for (const b of buttons) expect(b.textContent).toContain("Details");
    const lead = screen.getByRole("button", { name: "Details of ui-lead" });
    fireEvent.click(lead);
    expect(onDetails).toHaveBeenCalledWith("ui-lead");
  });
});
