// A labelling task that asks a question has nobody to answer it: the dispatcher
// cancels it and treats it as ended without an answer.
import { beforeEach, describe, expect, it } from "vitest";
import {
  jobs,
  made,
  queue,
  reset,
  settings,
  store,
  tick,
} from "./dispatcher-seed.ts";

beforeEach(reset);

/** The labelling task of the job at `index` stops to ask something. */
function ask(index: number): string {
  const id = jobs()[index]?.labelTaskId as string;
  store.tasks.setState(id, "working");
  store.tasks.setState(id, "input-required");
  return id;
}

describe("labellingTick on a labelling task that asks a question", () => {
  it("cancels the task", async () => {
    queue("t_a");
    settings();
    await tick();
    const id = ask(0);
    await tick();
    expect(store.tasks.get(id)?.state).toBe("canceled");
  });

  it("retries once, then fails the job", async () => {
    queue("t_a");
    settings();
    await tick();
    ask(0);
    await tick();
    expect(jobs()).toMatchObject([
      { attempt: 1, state: "retried" },
      { attempt: 2, state: "working" },
    ]);
    const second = ask(1);
    await tick();
    await tick();
    expect(store.tasks.get(second)?.state).toBe("canceled");
    expect(jobs()).toMatchObject([
      { attempt: 1, state: "retried" },
      { attempt: 2, state: "failed" },
    ]);
    expect(made()).toHaveLength(2);
  });

  it("frees its place under maxRunning for the next item", async () => {
    queue("t_a", "t_b");
    settings({ maxRunning: 1 });
    await tick();
    ask(0);
    await tick();
    expect(jobs()).toHaveLength(2);
    ask(1);
    await tick();
    expect(jobs()).toContainEqual(
      expect.objectContaining({ taskId: "t_b", state: "working" }),
    );
  });
});
