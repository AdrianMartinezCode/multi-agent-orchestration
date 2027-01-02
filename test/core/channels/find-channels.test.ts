import { describe, expect, it } from "vitest";
import { FindChannelsQuery } from "../../../src/features/channels/queries/find-channels/find-channels.query.ts";
import { FindChannelsUseCase } from "../../../src/features/channels/queries/find-channels/find-channels.use-case.ts";
import { channelWorld } from "./channel-world.ts";

function setup() {
  const world = channelWorld();
  const find = new FindChannelsUseCase(
    world.findTaskChain,
    world.listSubtasks,
    world.listTeams,
    world.settings,
  );
  const of = (id: string | null) =>
    find.execute(new FindChannelsQuery(id)).channels;
  const ids = (id: string | null) => of(id).map((c) => c.channel.id);
  return { world, of, ids };
}

describe("FindChannelsUseCase", () => {
  it("gives no channels without a task or for an unknown one", () => {
    const { ids } = setup();
    expect(ids(null)).toEqual([]);
    expect(ids("nope")).toEqual([]);
  });

  it("gives the task of a team lead its own channel, and those below it the same", () => {
    const { of, ids } = setup();
    expect(ids("lead")).toEqual(["task:lead"]);
    expect(of("lead")[0]?.ownsChannel).toBe(true);
    expect(ids("a")).toEqual(["task:lead"]);
    expect(of("a")[0]?.ownsChannel).toBe(false);
    expect(ids("leaf")).toEqual(["task:sub"]);
  });

  it("puts a lead below another lead in both, its own first", () => {
    const { ids } = setup();
    expect(ids("sub")).toEqual(["task:sub", "task:lead"]);
  });

  it("gives two tasks of one lead two channels", () => {
    const { world, ids } = setup();
    world.add("lead2", "boss");
    expect(ids("lead2")).toEqual(["task:lead2"]);
    expect(ids("lead")).toEqual(["task:lead"]);
  });

  it("opens no channel for a team that says so", () => {
    const { world, ids } = setup();
    world.closed.add("inner");
    expect(ids("leaf")).toEqual(["task:lead"]);
  });

  it("gives no channels to an agent that takes no part", () => {
    const { world, ids } = setup();
    world.out.add("worker");
    expect(ids("a")).toEqual([]);
  });

  it("counts as members the owner and those below it, not below a nested owner", () => {
    const { of } = setup();
    const members = of("a")[0]?.members.map((t) => t.id);
    expect(members?.[0]).toBe("lead");
    expect(members?.toSorted()).toEqual(["a", "b", "lead", "sub"]);
  });
});
