import { describe, expect, it } from "vitest";
import { Channel } from "../../../src/features/channels/domain/model/channel.ts";

describe("Channel.of", () => {
  it("gives a task's channel the id task:<taskId> and keeps the owner", () => {
    const owner = { kind: "task", taskId: "t_1" } as const;
    expect(Channel.of(owner)).toEqual({ id: "task:t_1", owner });
  });

  it("gives a run's channel the id run:<runId> and keeps the owner", () => {
    const owner = { kind: "run", runId: "r_1" } as const;
    expect(Channel.of(owner)).toEqual({ id: "run:r_1", owner });
  });
});
