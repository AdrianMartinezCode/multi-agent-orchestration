// @vitest-environment jsdom
// The verification-loop panel (ADR 0119): the loop with its exits, and each
// run's iterations, verdict chips, findings carried back and outcome.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VerificationLoopPanel } from "../src/components/workflow-kinds/VerificationLoopPanel.tsx";
import { diffLine, outcomeWords } from "../src/verification-loop.ts";
import type { WorkflowDetail } from "../src/wire.ts";
import type {
  LoopIteration,
  VerificationLoopView,
} from "../src/wire-verification-loop.ts";

afterEach(cleanup);

const iter = (
  n: number,
  verdicts: ("pass" | "fail" | undefined)[],
  blocking: string[] = [],
  diff = { new: 0, resolved: 0, persisting: 0 },
): LoopIteration => ({
  n,
  maker: { task: `t_m${n}`, agent: "builder", state: "completed" },
  verifiers: verdicts.map((v, i) => ({
    task: `t_v${n}${i}`,
    agent: i === 0 ? "verifier" : "reviewer",
    state: v ? "completed" : "working",
    ...(v && { verdict: v }),
    findings: [],
  })),
  verdict: verdicts.includes(undefined)
    ? "pending"
    : verdicts.includes("fail")
      ? "fail"
      : "pass",
  blocking,
  diff,
});

const view: VerificationLoopView = {
  settings: {
    maxIterations: 3,
    onExhausted: "escalate",
    budgetUsd: 8,
    protectedPaths: ["test/**"],
  },
  maker: { file: "make.md", role: "maker", agent: "builder" },
  verifiers: [
    {
      file: "run-checks.md",
      role: "verifier",
      agent: "verifier",
      check: "executable",
    },
    { file: "review.md", role: "verifier", agent: "reviewer", check: "model" },
  ],
  runs: [
    {
      task: "t_run1",
      maxIterations: 3,
      outcome: "running",
      chip: "verify 2/3",
      iterations: [
        iter(1, ["fail", "pass"], ["tests fail"]),
        iter(2, ["pass", undefined]),
      ],
    },
  ],
};

const detail = (kindView: unknown): WorkflowDetail => ({
  name: "verify-change",
  owner: "shared",
  kind: "verification-loop",
  files: 5,
  subWorkflows: 0,
  attachedBy: ["team:dev"],
  errors: [],
  dir: "/w",
  body: "",
  steps: [
    { id: "make", title: "Builder makes" },
    { id: "run-checks", title: "Verifier runs checks" },
    { id: "review", title: "Reviewer judges" },
    { id: "criteria", title: "The criteria" },
  ],
  runs: [
    {
      task: "t_run1",
      title: "Add a flag",
      state: "working",
      costUsd: 1,
      steps: 4,
      thread: "task:t_run1",
      createdAt: "2026-12-10T00:00:00Z",
    },
  ],
  kindView,
});

describe("VerificationLoopPanel", () => {
  it("draws the maker, the verifiers and the exits", () => {
    render(<VerificationLoopPanel detail={detail(view)} onOpen={() => {}} />);
    const loop = screen.getByRole("figure", { name: "The loop" });
    expect(within(loop).getByText("Builder makes")).toBeTruthy();
    expect(within(loop).getByText("verifier · executable check")).toBeTruthy();
    expect(within(loop).getByText("verifier · model check")).toBeTruthy();
    expect(loop.textContent).toContain("at most 3 iterations");
    expect(document.body.textContent).toContain("at $8 spent");
    expect(document.body.textContent).toContain("the lead asks you");
    expect(document.body.textContent).toContain("test/**");
    expect(screen.getByLabelText("Other files").textContent).toContain(
      "criteria.md",
    );
  });

  it("draws each run's iterations, verdicts and findings sent back", () => {
    render(<VerificationLoopPanel detail={detail(view)} onOpen={() => {}} />);
    const iters = screen.getByRole("list", { name: "Iterations" });
    const rows = [...iters.children] as HTMLElement[];
    expect(rows[0]?.textContent).toContain("1/3");
    expect(
      within(rows[0] as HTMLElement).getByText("verifier: fail"),
    ).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText("Findings sent back"),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).getByText("reviewer: checking"),
    ).toBeTruthy();
    expect(screen.getByText("Add a flag")).toBeTruthy();
    expect(screen.getByText("verify 2/3")).toBeTruthy();
    expect(screen.getByText("iteration 2/3")).toBeTruthy();
  });

  it("falls back to the sequence without a kind view", () => {
    render(
      <VerificationLoopPanel detail={detail(undefined)} onOpen={() => {}} />,
    );
    expect(screen.queryByRole("figure")).toBeNull();
    expect(screen.getByRole("list", { name: "Steps" })).toBeTruthy();
  });
});

describe("loop words", () => {
  it("says the findings diff and the outcome", () => {
    const it2 = iter(2, ["fail"], ["a", "b"], {
      new: 1,
      resolved: 2,
      persisting: 1,
    });
    expect(diffLine(it2, false)).toBe(
      "2 blocking · 1 new · 2 fixed · 1 still there",
    );
    expect(diffLine(it2, true)).toBe("2 blocking");
    expect(diffLine(iter(1, ["pass"]), true)).toBe("no blocking findings");
    expect(outcomeWords("escalated")).toEqual({
      label: "asking you",
      tone: "warn",
    });
    expect(outcomeWords("passed").tone).toBe("ok");
  });
});
