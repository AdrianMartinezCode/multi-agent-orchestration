import { describe, expect, it } from "vitest";
import { TakeStepCommand } from "../../../src/features/channels/commands/take-step/take-step.command.ts";
import { TakeStepUseCase } from "../../../src/features/channels/commands/take-step/take-step.use-case.ts";
import { FindChannelsUseCase } from "../../../src/features/channels/queries/find-channels/find-channels.use-case.ts";
import { CHANNEL, channelWorld, refuseReadStates } from "./channel-world.ts";

function setup() {
  const world = channelWorld();
  const useCase = new TakeStepUseCase(
    new FindChannelsUseCase(
      world.findTaskChain,
      world.listSubtasks,
      world.listTeams,
      world.settings,
    ),
    world.repo,
  );
  const stepAs = (taskId: string, toolCall = 0) =>
    useCase.execute(
      new TakeStepCommand(taskId, { context: "s1", turn: "t1", toolCall }),
    );
  const step = (toolCall = 0) => stepAs("a", toolCall);
  return { world, step, stepAs };
}

describe("TakeStepUseCase", () => {
  it("adds nothing when there are no messages", async () => {
    const { step } = setup();
    expect(await step()).toBeNull();
  });

  it("gives a mention in full once in a context", async () => {
    const { world, step } = setup();
    await world.seed("b", "@worker look\nthe details");
    const added = await step();
    expect(added?.channelId).toBe(CHANNEL);
    expect(added?.text).toContain("the details");
    expect(await step(1)).toBeNull();
  });

  it("gives the pending line for a post that mentions nobody, once", async () => {
    const { world, step } = setup();
    await world.seed("b", "a headline\nthe details");
    const added = await step();
    expect(added?.text).toContain("a headline");
    expect(added?.text).not.toContain("the details");
    expect(await step()).toBeNull();
  });

  it("gives a post older than the task as a headline only", async () => {
    const { world, step } = setup();
    await world.seed("b", "@all old news\nthe details", {
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    const added = await step();
    expect(added?.text).toContain("old news");
    expect(added?.text).not.toContain("the details");
  });

  it("gives an old post naming the reader's own task id in full", async () => {
    const { world, step } = setup();
    await world.seed("b", "@a old news\nthe details", {
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    const added = await step();
    expect(added?.text).toContain("the details");
  });

  it("gives an old mention of the agent in full to the first instance only", async () => {
    const { world, stepAs } = setup();
    world.add("w2", "worker", "lead");
    world.set("w2", { createdAt: "2026-01-03T00:00:00.000Z" });
    await world.seed("b", "@worker look\nthe details", {
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    expect((await stepAs("a"))?.text).toContain("the details");
    const later = await stepAs("w2");
    expect(later?.text).toContain("look");
    expect(later?.text).not.toContain("the details");
  });

  it("gives a mention in full to the first instance of its agent in member order only", async () => {
    const { world, stepAs } = setup();
    world.add("w2", "worker", "lead");
    world.set("w2", { createdAt: "2026-01-01T00:00:00.000Z" });
    // Older than both tasks, so only the first instance of the agent gets it.
    await world.seed("b", "@worker look\nthe details", {
      createdAt: "2025-01-01T00:00:00.000Z",
    });
    world.set("w2", { createdAt: world.tasks.get("a")?.createdAt ?? "" });
    expect((await stepAs("a"))?.text).toContain("the details");
    expect((await stepAs("w2"))?.text).not.toContain("the details");
  });

  it("gives the mention of its own channel's lead over a line of its own channel", async () => {
    const { world, stepAs } = setup();
    await world.seed("leaf", "a line", { channel: "task:sub" });
    await world.seed("a", "@head look\nthe details");
    const added = await stepAs("sub");
    expect(added?.channelId).toBe(CHANNEL);
    expect(added?.text).toContain("the details");
  });

  it("still gives the text when storing its read state is refused once", async () => {
    const { world, step } = setup();
    await world.seed("b", "@a hello\nthe details");
    refuseReadStates(world.repo, 1);
    expect((await step())?.text).toContain("the details");
  });

  it("gives nothing when storing its read state is refused three times", async () => {
    const { world, step } = setup();
    await world.seed("b", "@a hello\nthe details");
    refuseReadStates(world.repo, 3);
    expect(await step()).toBeNull();
  });
});
