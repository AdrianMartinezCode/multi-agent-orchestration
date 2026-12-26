// @vitest-environment jsdom
// A task's error goes once the action is tried again or a later load succeeds.
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import {
  AT,
  click,
  enter,
  FakeSource,
  fail,
  json,
  settle,
  stubPage,
  task,
  type,
  world,
} from "./page-harness.tsx";

stubPage();

const open = async (address: string) => {
  window.history.replaceState(null, "", address);
  render(<App />);
  await settle();
};

describe("a task's error", () => {
  it("goes when Cancel task is clicked again, and stays gone on success", async () => {
    world.tasks = [task()];
    let tries = 0;
    let succeed = () => {};
    const second = new Promise<Response>((r) => {
      succeed = () => r(json(task()));
    });
    world.answer = (path) => {
      if (path !== "/api/tasks/t_1/cancel") return undefined;
      tries += 1;
      return tries === 1 ? fail("cancel exploded") : second;
    };
    await open("/tasks/t_1");
    const cancel = () => screen.getByRole("button", { name: "Cancel task" });
    await click(cancel());
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("cancel exploded");
    await click(cancel());
    expect(screen.queryByText(/cancel exploded/)).toBeNull();
    succeed();
    await settle();
    expect(screen.queryByText(/cancel exploded/)).toBeNull();
  });

  it("goes when a task answer that failed is sent again successfully", async () => {
    world.tasks = [task({ state: "input-required" })];
    world.events = [
      {
        seq: 1,
        taskId: "t_1",
        type: "task.state",
        data: { state: "input-required", question: "Which port?" },
        at: AT,
      },
    ];
    let tries = 0;
    world.answer = (path) => {
      if (path !== "/api/tasks/t_1/reply") return undefined;
      tries += 1;
      return tries === 1 ? fail("reply exploded") : json(task());
    };
    await open("/tasks/t_1");
    const box = screen.getByRole("textbox", { name: "answer" });
    type(box, "8080");
    await enter(box);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("reply exploded");
    await enter(box);
    await settle();
    expect(tries).toBe(2);
    expect(screen.queryByText(/reply exploded/)).toBeNull();
  });

  it("of a failed task list poll is gone after a later poll succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.tasks = [task()];
    let down = false;
    let failures = 0;
    world.answer = (path) => {
      if (path !== "/api/tasks" || !down) return undefined;
      failures += 1;
      return fail("list exploded");
    };
    await open("/tasks");
    const poll = async () => {
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await settle();
    };
    down = true;
    await poll();
    expect(failures).toBeGreaterThan(0);
    down = false;
    await poll();
    expect(screen.queryByText(/list exploded/)).toBeNull();
  });

  it("of a failed task panel refresh is gone after a later refresh succeeds", async () => {
    world.tasks = [task()];
    let down = false;
    let failures = 0;
    world.answer = (path) => {
      if (path !== "/api/tasks/t_1" || !down) return undefined;
      failures += 1;
      return fail("refresh exploded");
    };
    await open("/tasks/t_1");
    // A milestone on the task's own stream makes the panel read the task again.
    const milestone = async (seq: number) => {
      const stream = FakeSource.all.findLast((s) =>
        s.url.startsWith("/api/tasks/t_1/stream"),
      );
      await act(async () =>
        stream?.emit("task_event", {
          seq,
          taskId: "t_1",
          type: "run.done",
          data: { messageId: "m1" },
          at: AT,
        }),
      );
      await settle();
    };
    down = true;
    await milestone(1);
    expect(failures).toBeGreaterThan(0);
    down = false;
    await milestone(2);
    expect(screen.queryByText(/refresh exploded/)).toBeNull();
  });
});
