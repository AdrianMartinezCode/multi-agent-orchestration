// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentSections } from "../src/components/AgentSections.tsx";
import type { Approval, Question } from "../src/wire.ts";

afterEach(cleanup);

const question = {
  id: "q1",
  agent: "lead",
  thread: "t1",
  messageId: "m1",
  question: "Build it now?",
  options: [],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
} as Question;

const base = {
  description: "Plans the work and splits it.",
  reaches: ["researcher", "architect"],
  maxBudgetUsd: 1,
  openTask: { spent: 0.9 } as { spent: number; max?: number },
  questions: [] as Question[],
  approvals: [] as Approval[],
};

const budget = () => screen.getByRole("region", { name: "Budget" });
const canTalkTo = () => screen.getByRole("region", { name: "Can talk to" });

describe("AgentSections", () => {
  it("has plain sections: Role, Can talk to, Budget, Waiting on you", () => {
    render(<AgentSections {...base} />);
    for (const name of ["Role", "Can talk to", "Budget", "Waiting on you"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(screen.getByText("Plans the work and splits it.")).toBeTruthy();
    expect(screen.getByText(/researcher, architect/)).toBeTruthy();
    expect(screen.getByText(/near limit/)).toBeTruthy();
  });

  it("meters the open task against the agent's limit and calls it the open task", () => {
    render(<AgentSections {...base} />);
    expect(budget().textContent).toContain("$0.90 of $1.00 · near limit");
    expect(budget().textContent).toContain("open task");
  });

  it("prefers the open task's own limit over the agent's", () => {
    render(<AgentSections {...base} openTask={{ spent: 0.9, max: 5 }} />);
    expect(budget().textContent).toContain("$0.90 of $5.00");
    expect(budget().textContent).not.toContain("near limit");
  });

  it("meters an open task against its own limit when the agent sets none", () => {
    const { maxBudgetUsd: _, ...noMax } = base;
    render(<AgentSections {...noMax} openTask={{ spent: 1, max: 2 }} />);
    expect(budget().textContent).toContain("$1.00 of $2.00");
  });

  it("says no task is open, and the limit per task, when there is no open task", () => {
    const { openTask: _, ...noTask } = base;
    render(<AgentSections {...noTask} />);
    expect(budget().textContent).toContain("No open task.");
    expect(budget().textContent).toMatch(/per task/);
    expect(budget().textContent).toContain("$1.00");
    expect(budget().textContent).not.toContain("near limit");
  });

  it("says only that no task is open when there is no task and no limit", () => {
    const { openTask: _, maxBudgetUsd: __, ...bare } = base;
    render(<AgentSections {...bare} />);
    expect(budget().textContent).toContain("No open task.");
    expect(budget().textContent).not.toContain("per task");
  });

  it("shows who it messages and who it hands tasks to", () => {
    render(
      <AgentSections
        {...base}
        reaches={[]}
        handsTo="architect, builder, reviewer"
      />,
    );
    expect(canTalkTo().textContent).toContain("Messages");
    expect(canTalkTo().textContent).toContain("Hands tasks to");
    expect(canTalkTo().textContent).toContain("nobody");
    expect(canTalkTo().textContent).toContain("architect, builder, reviewer");
  });

  it("hands tasks to nobody by default", () => {
    render(<AgentSections {...base} />);
    expect(canTalkTo().textContent).toMatch(/Hands tasks to\s*:?\s*nobody/);
    expect(canTalkTo().textContent).toContain("researcher, architect");
  });

  it("says nothing waits only when nothing does", () => {
    render(<AgentSections {...base} />);
    expect(screen.getByText("Nothing waiting.")).toBeTruthy();
  });

  it("counts the same questions the card shows", () => {
    render(<AgentSections {...base} questions={[question]} />);
    expect(screen.getByText("1 question")).toBeTruthy();
    expect(screen.queryByText("Nothing waiting.")).toBeNull();
  });
});
