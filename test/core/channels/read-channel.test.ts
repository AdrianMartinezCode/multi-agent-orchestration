import { describe, expect, it } from "vitest";
import { ReadChannelCommand } from "../../../src/features/channels/commands/read-channel/read-channel.command.ts";
import { ReadChannelUseCase } from "../../../src/features/channels/commands/read-channel/read-channel.use-case.ts";
import { TakeStepCommand } from "../../../src/features/channels/commands/take-step/take-step.command.ts";
import { TakeStepUseCase } from "../../../src/features/channels/commands/take-step/take-step.use-case.ts";
import { ChannelRefusedError } from "../../../src/features/channels/domain/errors/channel-refused.error.ts";
import { UnknownPostError } from "../../../src/features/channels/domain/errors/unknown-post.error.ts";
import { FindChannelsUseCase } from "../../../src/features/channels/queries/find-channels/find-channels.use-case.ts";
import { CHANNEL, channelWorld, refuseReadStates } from "./channel-world.ts";

function setup() {
  const world = channelWorld();
  const find = new FindChannelsUseCase(
    world.findTaskChain,
    world.listSubtasks,
    world.listTeams,
    world.settings,
  );
  const useCase = new ReadChannelUseCase(find, world.repo, world.turns);
  const takeStep = new TakeStepUseCase(find, world.repo);
  const read = (what?: ReadChannelCommand["what"], taskId = "a") =>
    useCase.execute(new ReadChannelCommand(taskId, "s1", what));
  const seqs = async (what?: ReadChannelCommand["what"]) =>
    (await read(what)).messages.map((m) => m.seq);
  const step = () =>
    takeStep.execute(
      // The same context as the reads of message s1, claimed no time.
      new TakeStepCommand("a", { context: "s1:0", turn: "t1", toolCall: 0 }),
    );
  return { world, read, seqs, step };
}

describe("ReadChannelUseCase", () => {
  it("reads what is pending and new replies to own posts, then nothing", async () => {
    const { world, seqs, step } = setup();
    const mine = await world.seed("a", "my question");
    const other = await world.seed("b", "news");
    await world.seed("b", "answer", { replyTo: mine.id });
    await world.seed("lead", "not for me", { replyTo: other.id });
    expect(await seqs()).toEqual([2, 3]);
    expect(await step()).toBeNull();
    expect(await seqs()).toEqual([]);
  });

  it("does not move the numbers back when a step ran during the read", async () => {
    const { world, read, step } = setup();
    await world.seed("b", "@a first\nbody one");
    const messages = world.repo.messages.bind(world.repo);
    let racing = true;
    let newest = 0;
    world.repo.messages = async (...args) => {
      const snapshot = await messages(...args);
      if (racing) {
        racing = false;
        newest = (await world.seed("b", "@a second\nbody two")).seq;
        await step();
      }
      return snapshot;
    };
    await read();
    expect((await world.repo.readState(CHANNEL, "a"))?.given).toBe(newest);
  });

  it("reads every message with all", async () => {
    const { world, seqs } = setup();
    await world.seed("a", "mine");
    await world.seed("b", "theirs");
    await seqs();
    expect(await seqs({ all: true })).toEqual([1, 2]);
  });

  it("reads a thread without marking earlier unread posts as read", async () => {
    const { world, seqs } = setup();
    await world.seed("b", "first");
    const post = await world.seed("b", "second");
    await world.seed("lead", "answer", { replyTo: post.id });
    expect(await seqs({ thread: 3 })).toEqual([2, 3]);
    expect(await seqs()).toContain(1);
  });

  it("lists the numbers of the tainted messages", async () => {
    const { world, read } = setup();
    await world.seed("b", "clean");
    await world.seed("b", "from outside", { tainted: true });
    expect((await read()).tainted).toEqual([2]);
  });

  it("refuses no channel, a channel of others and an unknown number", async () => {
    const { world, read } = setup();
    world.add("alone", "worker");
    await expect(read({}, "alone")).rejects.toThrow(ChannelRefusedError);
    await expect(read({ channel: "task:sub" })).rejects.toThrow(
      ChannelRefusedError,
    );
    await expect(read({ thread: 9 })).rejects.toThrow(UnknownPostError);
  });

  it("reads a reply to own post that a step only counted, then not again", async () => {
    const { world, seqs, step } = setup();
    const mine = await world.seed("a", "my question");
    await world.seed("b", "an answer", { replyTo: mine.id });
    expect((await step())?.text).toContain("new replies to your posts: 1");
    expect(await seqs()).toEqual([2]);
    expect(await step()).toBeNull();
  });

  it("still answers a read when storing its read state is refused three times", async () => {
    const { world, seqs } = setup();
    await world.seed("b", "news");
    refuseReadStates(world.repo, 3);
    expect(await seqs()).toEqual([1]);
  });
});
