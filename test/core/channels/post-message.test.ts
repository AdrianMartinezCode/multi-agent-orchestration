import { describe, expect, it } from "vitest";
import { PostMessageCommand } from "../../../src/features/channels/commands/post-message/post-message.command.ts";
import { PostMessageUseCase } from "../../../src/features/channels/commands/post-message/post-message.use-case.ts";
import { ChannelRefusedError } from "../../../src/features/channels/domain/errors/channel-refused.error.ts";
import { UnknownPostError } from "../../../src/features/channels/domain/errors/unknown-post.error.ts";
import { FindChannelsUseCase } from "../../../src/features/channels/queries/find-channels/find-channels.use-case.ts";
import { FakeClock } from "../fakes/fake-clock.ts";
import { RecordingEvents } from "../fakes/recording-events.ts";
import { CHANNEL, channelWorld } from "./channel-world.ts";

function setup() {
  const world = channelWorld();
  let n = 0;
  const next = () => `id${++n}`;
  const events = new RecordingEvents();
  const useCase = new PostMessageUseCase(
    new FindChannelsUseCase(
      world.findTaskChain,
      world.listSubtasks,
      world.listTeams,
      world.settings,
    ),
    world.repo,
    world.checkAgentExists,
    world.settings,
    world.turns,
    { uuid: next, shortId: next, taskId: next, approvalId: next } as never,
    new FakeClock(),
    events,
  );
  const post = (
    taskId: string,
    text: string,
    to?: PostMessageCommand["to"],
    created?: PostMessageCommand["created"],
  ) =>
    useCase.execute(
      new PostMessageCommand(
        { taskId, tainted: false, trigger: "go" },
        text,
        to,
        created,
      ),
    );
  return { world, events, post };
}

describe("PostMessageUseCase", () => {
  it("stores a post", async () => {
    const { world, post } = setup();
    const { message, repeated } = await post("a", "hello");
    expect(repeated).toBe(false);
    expect(message).toMatchObject({
      channelId: CHANNEL,
      seq: 1,
      replyTo: null,
      authorTaskId: "a",
      authorAgent: "worker",
      text: "hello",
    });
    expect(await world.repo.messages(CHANNEL)).toEqual([message]);
  });

  it("puts a reply, also one to a reply, under the post of that number", async () => {
    const { post } = setup();
    const { message } = await post("a", "question");
    const first = await post("b", "answer", { replyTo: 1 });
    const second = await post("a", "thanks", { replyTo: 2 });
    expect(first.message.replyTo).toBe(message.id);
    expect(second.message.replyTo).toBe(message.id);
  });

  it("refuses a task without a channel, a channel of others and an ended owner", async () => {
    const { world, post } = setup();
    world.add("alone", "worker");
    await expect(post("alone", "x")).rejects.toThrow(ChannelRefusedError);
    await expect(post("a", "x", { channel: "task:sub" })).rejects.toThrow(
      ChannelRefusedError,
    );
    world.set("lead", { state: "completed" });
    await expect(post("a", "x")).rejects.toThrow(ChannelRefusedError);
  });

  it("refuses a reply to an unknown number", async () => {
    const { post } = setup();
    await expect(post("a", "x", { replyTo: 9 })).rejects.toThrow(
      UnknownPostError,
    );
  });

  it("stores the same text of the same trigger once, with one event", async () => {
    const { world, events, post } = setup();
    await post("a", "hello");
    const again = await post("a", "hello");
    expect(again.repeated).toBe(true);
    expect(await world.repo.messages(CHANNEL)).toHaveLength(1);
    expect(events.emitted).toEqual([
      { type: "channel_message_posted", channel: CHANNEL, seq: 1, task: "a" },
    ]);
  });

  it("says whom each mention reaches, never the author", async () => {
    const { world, post } = setup();
    world.running.add("lead");
    world.set("b", { state: "input-required" });
    world.set("sub", { state: "completed" });
    world.add("c", "writer", "lead");
    world.set("c", { state: "submitted" });
    world.out.add("head");
    const { reach } = await post(
      "a",
      "@lead @b @sub @c @n @spare @head @nobody @a",
      {},
      [{ taskId: "n", agent: "worker" }],
    );
    const states = Object.fromEntries(
      reach.map((r) => [r.mention, r.reached.map((x) => x.state)]),
    );
    expect(states).toMatchObject({
      lead: ["running"],
      b: ["idle"],
      sub: ["takes no part"],
      c: ["not started"],
      n: ["not started"],
      spare: ["not started"],
      head: ["takes no part"],
    });
    // The author is no target: its own mention is left out of the answer.
    expect(states).not.toHaveProperty("a");
    expect(reach.find((r) => r.mention === "nobody")?.known).toBe(false);
  });

  it("says that an ended task is ended", async () => {
    const { world, post } = setup();
    world.set("b", { state: "failed" });
    const { reach } = await post("a", "@b");
    expect(reach[0]?.reached[0]?.state).toBe("ended");
  });

  it("says a working task is idle without a turn running and running with one", async () => {
    const { world, post } = setup();
    const idle = await post("a", "@b one");
    expect(idle.reach[0]?.reached[0]?.state).toBe("idle");
    world.running.add("b");
    const running = await post("a", "@b two");
    expect(running.reach[0]?.reached[0]?.state).toBe("running");
  });

  it("says an input-required task with a turn running is running", async () => {
    const { world, post } = setup();
    world.set("b", { state: "input-required" });
    world.running.add("b");
    const { reach } = await post("a", "@b");
    expect(reach[0]?.reached[0]?.state).toBe("running");
  });

  it("posts a task without a channel to its own, and to the one named", async () => {
    const { post } = setup();
    const own = await post("sub", "hello");
    expect(own.message.channelId).toBe("task:sub");
    const named = await post("sub", "hi", { channel: CHANNEL });
    expect(named.message.channelId).toBe(CHANNEL);
  });

  it("does not reach a created task from a channel its author does not own", async () => {
    const { post } = setup();
    const { reach } = await post("sub", "@n hi", { channel: CHANNEL }, [
      { taskId: "n", agent: "worker" },
    ]);
    const reached = reach.find((r) => r.mention === "n")?.reached ?? [];
    expect(reached.map((r) => r.taskId)).not.toContain("n");
  });

  it("reaches a created task in the channel its author owns", async () => {
    const { post } = setup();
    const { reach } = await post("sub", "@n hi", { channel: "task:sub" }, [
      { taskId: "n", agent: "worker" },
    ]);
    const reached = reach.find((r) => r.mention === "n")?.reached ?? [];
    expect(reached.map((r) => r.taskId)).toContain("n");
  });

  it("reaches a created task in the lead channel its author names", async () => {
    const { post } = setup();
    const { reach } = await post("a", "@n hi", { channel: CHANNEL }, [
      { taskId: "n", agent: "worker" },
    ]);
    const reached = reach.find((r) => r.mention === "n")?.reached ?? [];
    expect(reached.map((r) => r.taskId)).toContain("n");
  });

  it("refuses a reply when its owner ends while the reply is numbered", async () => {
    const { world, post } = setup();
    await post("a", "question");
    const messages = world.repo.messages.bind(world.repo);
    world.repo.messages = async (...args) => {
      const page = await messages(...args);
      world.set("lead", { state: "completed" });
      return page;
    };
    await expect(post("b", "answer", { replyTo: 1 })).rejects.toThrow(
      ChannelRefusedError,
    );
    expect(await messages(CHANNEL)).toHaveLength(1);
  });
});
