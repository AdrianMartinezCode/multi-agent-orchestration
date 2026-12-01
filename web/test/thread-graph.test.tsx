// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadGraph } from "../src/components/ThreadGraph.tsx";
import { layoutGraph } from "../src/layout.ts";
import type { ThreadGraph as Graph } from "../src/wire.ts";

afterEach(cleanup);

const graph: Graph = {
  thread: "t1",
  root: "human",
  nodes: [
    { id: "human", kind: "human" },
    { id: "coder", kind: "agent" },
  ],
  subconversations: [],
  edges: [{ from: "human", to: "coder", subconversation: null }],
  subagents: [{ agent: "coder", type: "Explore", turns: 1, calls: 3 }],
};

describe("ThreadGraph", () => {
  it("draws a dashed subagent node that shows its runs when chosen", () => {
    const onSubagent = vi.fn();
    render(
      <ThreadGraph
        graph={graph}
        layout={layoutGraph(graph)}
        states={{}}
        selected={null}
        onSelect={() => {}}
        selectedSubagent={null}
        onSubagent={onSubagent}
      />,
    );
    const node = screen.getByRole("button", {
      name: "coder used subagent Explore in 1 turn, 3 tool calls",
    });
    expect(node.querySelector("rect")?.getAttribute("class")).toBe("sub-box");
    fireEvent.click(node);
    expect(onSubagent).toHaveBeenCalledWith({
      agent: "coder",
      type: "Explore",
    });
  });
});
