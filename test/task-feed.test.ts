import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { milestoneLine } from "../src/core/app/task-feed.ts";
import { MILESTONES } from "../src/core/app/task-service.ts";
import { Harness } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

describe("task feed lines for a timed-out run", () => {
  const timeout = (count: number, resumed?: boolean) => {
    const task = h.store.tasks.create({
      id: "t_0000feed",
      agent: "writer",
      requestedBy: "external:term",
      input: "x",
    });
    const event = h.store.tasks.append(task.id, "run.timeout", {
      messageId: "m1",
      agent: "writer",
      error: "claude timed out after 900000 ms",
      count,
      ...(resumed !== undefined && { resumed }),
    });
    return milestoneLine(task, event);
  };

  it("the first timeout reads as resumed once", () => {
    expect(timeout(1)).toBe(
      "[writer · t_0000feed] timed out, resumed once: claude timed out after 900000 ms",
    );
  });

  it("a first timeout that was not resumed does not read as resumed", () => {
    expect(timeout(1, false)).toBe(
      "[writer · t_0000feed] timed out, no attempts left: claude timed out after 900000 ms",
    );
  });

  it("the second timeout reads as timed out again", () => {
    expect(timeout(2)).toBe(
      "[writer · t_0000feed] timed out again: claude timed out after 900000 ms",
    );
  });

  it("run.timeout is a milestone outside watchers get", () => {
    expect(MILESTONES).toContain("run.timeout");
  });
});

describe("task feed lines for a stalled run", () => {
  const stalled = (resumed: boolean) => {
    const task = h.store.tasks.create({
      id: "t_0000feed",
      agent: "writer",
      requestedBy: "external:term",
      input: "x",
    });
    const event = h.store.tasks.append(task.id, "run.stalled", {
      messageId: "m1",
      agent: "writer",
      kind: "silent",
      error: "no progress for 21 min",
      minutes: 21,
      resumed,
    });
    return milestoneLine(task, event);
  };

  it("a stall that was resumed reads as resumed once", () => {
    expect(stalled(true)).toMatch(
      /^\[writer · t_0000feed\] stalled, resumed once: /,
    );
  });

  it("a stall that was not resumed reads as stalled", () => {
    expect(stalled(false)).toMatch(/^\[writer · t_0000feed\] stalled: /);
  });
});
