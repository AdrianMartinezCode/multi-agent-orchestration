import { describe, expect, it } from "vitest";
import {
  questionOf,
  runsOf,
  type TaskDetail,
  withEvents,
} from "../src/tasks.ts";
import type { Task, TaskEvent } from "../src/wire.ts";

let seq = 0;
const ev = (
  type: TaskEvent["type"],
  data: Record<string, unknown>,
): TaskEvent => ({
  taskId: "t1",
  seq: ++seq,
  type,
  data,
  at: "2026-12-06T00:00:00Z",
});

describe("task tree (ADR 0070)", () => {
  it("groups subagents under the run that started them", () => {
    seq = 0;
    const events = [
      ev("run.started", { messageId: "m1", agent: "researcher" }),
      ev("subagent.started", {
        subagent: "research-worker",
        toolUseId: "a",
        description: "Q1",
      }),
      ev("subagent.started", { subagent: "research-worker", toolUseId: "b" }),
      ev("subagent.done", {
        subagent: "research-worker",
        toolUseId: "a",
        status: "completed",
        summary: "S1",
      }),
      ev("run.done", { messageId: "m1", agent: "researcher", status: "done" }),
      ev("run.started", { messageId: "m2", agent: "researcher" }),
    ];
    const runs = runsOf([...events, events[1] as TaskEvent]);
    expect(runs).toMatchObject([
      {
        messageId: "m1",
        status: "done",
        subagents: [
          { key: "a", status: "completed", summary: "S1", description: "Q1" },
          { key: "b", status: "running" },
        ],
      },
      { messageId: "m2", status: "running", subagents: [] },
    ]);
  });

  it("finds the open question and merges streamed state", () => {
    seq = 0;
    const asked = ev("task.state", {
      state: "input-required",
      question: "Which?",
    });
    expect(questionOf([asked])).toBe("Which?");
    const detail: TaskDetail = {
      task: { id: "t1", state: "working" } as Task,
      events: [asked],
      children: [],
      chain: [],
    };
    const done = ev("task.state", { state: "completed", result: "R" });
    const next = withEvents(detail, [asked, done]);
    expect(next.task).toMatchObject({ state: "completed", result: "R" });
    expect(next.events).toHaveLength(2);
    expect(questionOf(next.events)).toBeUndefined();
  });
});
