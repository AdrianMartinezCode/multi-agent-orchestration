import { describe, expect, it } from "vitest";
import type { StoredMessage } from "../../../src/core/message/domain/model/message.ts";
import { ThreadRunningTurnsReader } from "../../../src/features/channels/adapters/out/message/thread-running-turns.reader.ts";

const reader = (threads: Record<string, string[]>) =>
  new ThreadRunningTurnsReader({
    execute: ({ thread }) =>
      (threads[thread] ?? []).map((status) => ({ status }) as StoredMessage),
  });

describe("ThreadRunningTurnsReader", () => {
  it("says a turn runs while a message of the task thread is claimed", () => {
    const turns = reader({ "task:t1": ["done", "claimed"] });
    expect(turns.runsTurn("t1")).toBe(true);
  });

  it("says none runs for a thread that waits or has no message", () => {
    const turns = reader({ "task:t1": ["done", "queued"] });
    expect(turns.runsTurn("t1")).toBe(false);
    expect(turns.runsTurn("t2")).toBe(false);
  });

  it("gives the attempt of a message of the task thread", () => {
    const turns = new ThreadRunningTurnsReader({
      execute: () => [{ id: "m1", attempts: 2 } as StoredMessage],
    });
    expect(turns.attemptOf("t1", "m1")).toBe(2);
    expect(turns.attemptOf("t1", "m2")).toBe(0);
  });
});
