// @vitest-environment jsdom
// The evaluator's smaller findings: approvals in the banner and the thread row,
// the turn rows of Metrics, markdown marks, the chart's labels, the host path.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalCard } from "../src/components/ApprovalCard.tsx";
import { MetricsAgents } from "../src/components/MetricsAgents.tsx";
import { MetricsChart } from "../src/components/MetricsChart.tsx";
import { NeedsYouBanner } from "../src/components/NeedsYouBanner.tsx";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { WorkflowDetailPane } from "../src/components/WorkflowDetailPane.tsx";
import { WorkflowsView } from "../src/components/WorkflowsView.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type {
  Approval,
  MetricsRow,
  SeriesPoint,
  ThreadSummary,
} from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const approval = {
  id: "a1",
  agent: "builder",
  thread: "t1",
  action: "tool:Bash",
  args: { command: "git push origin claude/x" },
  rule: "gate/3",
} as unknown as Approval;

describe("an approval that needs you", () => {
  it("is pinned in the banner with a Review button that goes to its card", () => {
    render(
      <>
        <NeedsYouBanner questions={[]} approvals={[approval]} />
        <ApprovalCard approval={approval} onDecide={() => {}} />
      </>,
    );
    const banner = screen.getByRole("region", { name: /waiting for you/i });
    expect(banner.textContent).toContain("builder");
    expect(banner.textContent).toContain("push");
    fireEvent.click(within(banner).getByRole("button", { name: "Review" }));
    expect(document.activeElement?.id).toBe("approval-a1");
  });

  it("reads Approval, not Question, in the thread row", () => {
    const t: ThreadSummary = {
      id: "t1",
      root: "human",
      title: "Ship it",
      messages: 1,
      lastAt: "2026-12-09T10:00:00.000Z",
      active: 0,
      activeAgents: [],
      needsYou: 1,
      failed: false,
    };
    const state: UiState = { ...initialState, approvals: [approval] };
    render(
      <ThreadList
        state={state}
        threads={[t]}
        selected={null}
        onSelect={() => {}}
      />,
    );
    const row = screen.getByText("Ship it").closest("button") as HTMLElement;
    expect(within(row).getByText("Approval")).toBeTruthy();
    expect(within(row).queryByText("Question")).toBeNull();
  });
});

const turnRow = {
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

describe("the turns of an agent in Metrics", () => {
  const open = async (attempts: number) => {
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
                attempts,
                fallbacks: 0,
                costUsd: 0.4,
              },
            ],
          }),
          { status: 200 },
        ),
    );
    render(<MetricsAgents rows={[turnRow]} since="24h" thread={undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /builder/ }));
    return screen.findByRole("list", { name: "Turns of builder" });
  };

  it("has column headings over the values", async () => {
    const list = await open(1);
    const head = list.querySelector(".mx-turn-head") as HTMLElement;
    expect([...head.children].map((h) => h.textContent)).toEqual([
      "When",
      "Model",
      "Attempts",
      "Tokens",
      "Cost",
      "Time",
      "Context",
    ]);
  });

  it("does not say 0 attempts for a turn that succeeded", async () => {
    const list = await open(0);
    expect(list.textContent).not.toContain("0 attempts");
  });
});

describe("the cost chart's labels", () => {
  const at = (i: number, step: number) =>
    new Date(Date.UTC(2026, 11, 8, 12, 0) + i * step).toISOString();
  const series = (n: number, step: number): SeriesPoint[] =>
    Array.from({ length: n }, (_, i) => ({
      at: at(i, step),
      costUsd: 1,
      turns: 1,
      failed: 0,
    }));
  const ticks = (container: HTMLElement) =>
    [...container.querySelectorAll("text.tick")].filter(
      (t) => !(t.getAttribute("text-anchor") === "end" && t.getAttribute("dy")),
    );

  it("shows times for a day of half-hour windows", () => {
    const { container } = render(
      <MetricsChart series={series(49, 30 * 60_000)} range="24h" />,
    );
    const labels = ticks(container).map((t) => t.textContent ?? "");
    expect(labels.length).toBeGreaterThan(3);
    expect(labels.every((l) => /\d\d:\d\d/.test(l))).toBe(true);
  });

  it("keeps the last label of a week inside the picture", () => {
    const { container } = render(
      <MetricsChart series={series(169, 3_600_000)} range="7d" />,
    );
    const last = ticks(container).at(-1);
    expect(last?.getAttribute("text-anchor")).toBe("end");
  });
});

describe("markdown marks and the host path in workflows", () => {
  const listing = {
    workflows: [
      {
        name: "dev-change",
        owner: "team",
        ownerId: "dev",
        description: "Run `pnpm check` and **ship**",
        files: 2,
        subWorkflows: 0,
        attachedBy: [],
        errors: [],
        runs: 0,
        running: 0,
      },
    ],
    errors: [],
    unresolved: [],
  };

  it("shows a list description as plain text", () => {
    render(
      <WorkflowsView
        listing={listing as never}
        error=""
        onRetry={() => {}}
        selected={null}
        onSelect={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("Run pnpm check and ship")).toBeTruthy();
  });

  it("shows the detail's description as plain text and no absolute path", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            ...listing.workflows[0],
            dir: "/home/someone/repo/teams/dev/workflows/dev-change",
            body: "Use `pnpm check` and **ship**.",
            steps: [],
            runs: [],
          }),
          { status: 200 },
        ),
    );
    const { container } = render(
      <WorkflowDetailPane name="dev-change" onOpen={() => {}} />,
    );
    await waitFor(() => expect(container.textContent).toContain("2 files"));
    expect(container.textContent).toContain("Use pnpm check and ship.");
    expect(container.textContent).not.toContain("/home/someone");
  });

  it("clamps a list description with an ellipsis instead of one cut line", () => {
    const css = readFileSync(
      join(process.cwd(), "web/src/styles/workflows.css"),
      "utf8",
    );
    expect(css).toContain("-webkit-line-clamp");
  });
});
