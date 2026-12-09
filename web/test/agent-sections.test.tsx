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
  spentUsd: 0.9,
  questions: [] as Question[],
  approvals: [] as Approval[],
};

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
