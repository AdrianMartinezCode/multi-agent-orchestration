import { describe, expect, it } from "vitest";
import { ListMessagesQuery } from "../../../src/features/channels/queries/list-messages/list-messages.query.ts";
import { ListMessagesUseCase } from "../../../src/features/channels/queries/list-messages/list-messages.use-case.ts";
import { CHANNEL, channelWorld } from "./channel-world.ts";

function setup() {
  const world = channelWorld();
  const useCase = new ListMessagesUseCase(world.repo, world.findTaskChain);
  const list = (page?: ListMessagesQuery["page"]) =>
    useCase.execute(new ListMessagesQuery(CHANNEL, page));
  return { world, list };
}

describe("ListMessagesUseCase", () => {
  it("pages the messages by after and limit", async () => {
    const { world, list } = setup();
    for (const text of ["one", "two", "three"]) await world.seed("a", text);
    const { messages } = await list({ after: 1, limit: 1 });
    expect(messages.map((m) => m.text)).toEqual(["two"]);
  });

  it("says up to which number each instance was given the messages", async () => {
    const { world, list } = setup();
    await world.repo.saveReadState(
      CHANNEL,
      "b",
      {
        context: "s1",
        given: 2,
        before: 0,
        shown: 0,
        replies: 0,
        repliesRead: 0,
        delivery: null,
        line: null,
      },
      null,
    );
    expect((await list()).readers).toEqual([{ taskId: "b", given: 2 }]);
  });

  it("lists the posts, not the replies, of failed or canceled tasks", async () => {
    const { world, list } = setup();
    const post = await world.seed("a", "by a");
    await world.seed("b", "by b");
    await world.seed("lead", "by lead");
    await world.seed("b", "a reply", { replyTo: post.id });
    world.set("a", { state: "failed" });
    world.set("b", { state: "canceled" });
    expect((await list()).failedPosts).toEqual([1, 2]);
  });
});
