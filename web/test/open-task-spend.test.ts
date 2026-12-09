import { describe, expect, it } from "vitest";
import { openTaskSpend } from "../src/budget.ts";
import type { Task } from "../src/wire.ts";

const task = (over: Partial<Task>) =>
  ({
    id: "t_00000001",
    agent: "builder",
    state: "working",
    costUsd: 0,
    ...over,
  }) as Task;

describe("openTaskSpend", () => {
  it("is undefined when the agent has no tasks", () => {
    expect(openTaskSpend([], "builder")).toBeUndefined();
  });

  it("returns the spend and limit of the agent's open task", () => {
    const tasks = [task({ costUsd: 0.4, budgetUsd: 2 })];
    expect(openTaskSpend(tasks, "builder")).toEqual({ spent: 0.4, max: 2 });
  });

  it("takes the open task with the highest cost", () => {
    const tasks = [
      task({ id: "t_00000001", costUsd: 0.4, budgetUsd: 2 }),
      task({
        id: "t_00000002",
        state: "input-required",
        costUsd: 1.1,
        budgetUsd: 3,
      }),
      task({
        id: "t_00000003",
        state: "submitted",
        costUsd: 0.7,
        budgetUsd: 1,
      }),
    ];
    expect(openTaskSpend(tasks, "builder")).toEqual({ spent: 1.1, max: 3 });
  });

  it("ignores completed, failed and canceled tasks", () => {
    const tasks = [
      task({ state: "completed", costUsd: 5, budgetUsd: 9 }),
      task({ state: "failed", costUsd: 6, budgetUsd: 9 }),
      task({ state: "canceled", costUsd: 7, budgetUsd: 9 }),
    ];
    expect(openTaskSpend(tasks, "builder")).toBeUndefined();
  });

  it("ignores tasks of other agents", () => {
    const tasks = [
      task({ agent: "reviewer", costUsd: 3, budgetUsd: 4 }),
      task({ agent: "builder", costUsd: 0.2, budgetUsd: 1 }),
    ];
    expect(openTaskSpend(tasks, "builder")).toEqual({ spent: 0.2, max: 1 });
    expect(openTaskSpend(tasks, "architect")).toBeUndefined();
  });

  it("leaves max out when the open task has no budget", () => {
    const tasks = [task({ costUsd: 0.3 })];
    const spend = openTaskSpend(tasks, "builder");
    expect(spend?.spent).toBe(0.3);
    expect(spend?.max).toBeUndefined();
  });
});
