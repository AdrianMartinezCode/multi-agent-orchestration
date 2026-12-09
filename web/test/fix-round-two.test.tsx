// @vitest-environment jsdom
// The second UX fix round: empty Metrics table, turn-value headings, dated chart
// labels at midnight, one state word for a thread, chips that wrap and CSS that
// lets panes shrink.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetricsAgents } from "../src/components/MetricsAgents.tsx";
import { MetricsChart } from "../src/components/MetricsChart.tsx";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { WorkflowChip } from "../src/components/WorkflowChip.tsx";
import { initialState, type UiState } from "../src/model.ts";
import { threadPeople } from "../src/people.ts";
import type {
  AgentCard,
  Approval,
  MetricsRow,
  SeriesPoint,
  ThreadSummary,
} from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const css = (file: string) =>
  readFileSync(join(process.cwd(), "web/src/styles", file), "utf8");

describe("Metrics per agent with no rows", () => {
  it("says so instead of showing headers alone", () => {
    render(<MetricsAgents rows={[]} since="1h" thread={undefined} />);
    expect(screen.getByText("No agents ran in this range.")).toBeTruthy();
  });
});

describe("a turn row's values", () => {
  it("each carry their heading for screen readers", async () => {
    const row = {
      key: "builder",
      models: ["m"],
      costUsd: 1,
      turns: 1,
      agents: 1,
      failedTurns: 0,
      attempts: 1,
      fallbacks: 0,
      tokens: { in: 1, cached: 0, out: 1 },
      durationMs: { p50: 1, p95: 1 },
    } as MetricsRow;
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            rows: [
              {
                message: "m1",
                agent: "builder",
                thread: "t1",
                at: "2026-12-09T10:15:00.000Z",
                failed: false,
                attempts: 1,
                fallbacks: 0,
                costUsd: 0.4,
              },
            ],
          }),
          { status: 200 },
        ),
    );
    render(<MetricsAgents rows={[row]} since="24h" thread={undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /builder/ }));
    const list = await screen.findByRole("list", { name: "Turns of builder" });
    const turn = list.querySelector("li:not(.mx-turn-head)") as HTMLElement;
    const keys = [...turn.querySelectorAll(".mx-turn-k")].map((k) =>
      k.textContent?.trim(),
    );
    expect(keys).toEqual([
      "When",
      "Model",
      "Attempts",
      "Tokens",
      "Cost",
      "Time",
      "Context",
    ]);
  });
});

describe("the 24h chart across midnight", () => {
  // 15:00 local on one day to 15:00 on the next, in half-hour windows.
  const start = new Date(2026, 11, 8, 15, 0).getTime();
  const series: SeriesPoint[] = Array.from({ length: 49 }, (_, i) => ({
    at: new Date(start + i * 30 * 60_000).toISOString(),
    costUsd: 1,
    turns: 1,
    failed: 0,
  }));

  it("writes a date on the first label and on the first of the new day", () => {
    const { container } = render(<MetricsChart series={series} range="24h" />);
    const labels = [...container.querySelectorAll("text.tick")]
      .filter(
        (t) =>
          !(t.getAttribute("text-anchor") === "end" && t.getAttribute("dy")),
      )
      .map((t) => t.textContent ?? "");
    expect(labels[0]).toMatch(/^Dec 8 \d\d:\d\d$/);
    expect(labels.some((l) => /^Dec 9 \d\d:\d\d$/.test(l))).toBe(true);
    expect(labels.filter((l) => /^\d\d:\d\d$/.test(l)).length).toBeGreaterThan(
      1,
    );
  });
});

describe("one state word for a thread", () => {
  const approval = {
    id: "a1",
    agent: "builder",
    thread: "t1",
    action: "tool:Bash",
    args: {},
    rule: "gate/3",
  } as unknown as Approval;
  const summary: ThreadSummary = {
    id: "t1",
    root: "human",
    title: "Ship it",
    messages: 1,
    lastAt: "2026-12-09T10:00:00.000Z",
    active: 0,
    activeAgents: [],
    needsYou: 1,
    failed: false,
    lastAgent: "builder",
  };
  const builder = {
    id: "builder",
    name: "builder",
    state: "thinking",
  } as unknown as AgentCard;
  const state: UiState = {
    ...initialState,
    agents: [builder],
    approvals: [approval],
  };

  it("says needs you in the row, not done", () => {
    render(
      <ThreadList
        state={state}
        threads={[summary]}
        selected={null}
        onSelect={() => {}}
        now={Date.parse("2026-12-09T10:05:00.000Z")}
      />,
    );
    const row = screen.getByText("Ship it").closest("button") as HTMLElement;
    expect(within(row).getByText("builder · needs you · 5m")).toBeTruthy();
  });

  it("says waiting for the agent with the approval in the People tab", () => {
    const [person] = threadPeople(
      { ...state, selected: "t1" },
      "t1",
      { ...summary, activeAgents: ["builder"] },
      null,
    );
    expect(person?.state).toBe("waiting");
  });
});

describe("the workflow chip", () => {
  it("keeps its text whole in a span of its own", () => {
    const { container } = render(<WorkflowChip workflow="dev-change" />);
    expect(container.querySelector(".wf-chip-text")?.textContent).toBe(
      "dev-change",
    );
  });

  it("is never shrunk by its row", () => {
    expect(css("workflows.css")).toMatch(/\.wf-chip \{[^}]*flex: none/);
    expect(css("thread-list.css")).toMatch(/\.row-sub \{\s*flex-wrap: wrap/);
  });
});

describe("panes that may shrink", () => {
  it("gives the workflow body, so its steps and runs scroll in their own boxes, a shrinking column", () => {
    expect(css("workflows.css")).toMatch(
      /\.wf-body \{[^}]*grid-template-columns: minmax\(0, 1fr\)/,
    );
  });

  it("gives the timeline a shrinking column", () => {
    expect(css("views.css")).toMatch(
      /\.timeline \{[^}]*grid-template-columns: minmax\(0, 1fr\)/,
    );
  });
});
