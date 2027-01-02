import { describe, expect, it } from "vitest";
import { registry } from "../../src/features/registry.ts";
// The registry is loaded first, to avoid an import cycle.

import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { agentToolSpecs } from "../../src/core/engine/tool-call/bus-tools.ts";
import type { ChainContext } from "../../src/core/engine/tool-call/interceptor.ts";
import { CHANNEL_TOOL } from "../../src/features/channels/adapters/in/turn/channel.tool.ts";
import { PostMessageUseCase } from "../../src/features/channels/commands/post-message/post-message.use-case.ts";
import { ReadChannelUseCase } from "../../src/features/channels/commands/read-channel/read-channel.use-case.ts";
import { TakeStepCommand } from "../../src/features/channels/commands/take-step/take-step.command.ts";
import { TakeStepUseCase } from "../../src/features/channels/commands/take-step/take-step.use-case.ts";
import { ChannelRefusedError } from "../../src/features/channels/domain/errors/channel-refused.error.ts";
import { UnknownPostError } from "../../src/features/channels/domain/errors/unknown-post.error.ts";
import { FindChannelsUseCase } from "../../src/features/channels/queries/find-channels/find-channels.use-case.ts";
import { CHANNEL, channelWorld } from "../core/channels/channel-world.ts";

type Args = Record<string, unknown>;

function setup() {
  const world = channelWorld();
  const find = new FindChannelsUseCase(
    world.findTaskChain,
    world.listSubtasks,
    world.listTeams,
    world.settings,
  );
  let ids = 0;
  const post = new PostMessageUseCase(
    find,
    world.repo,
    world.checkAgentExists,
    world.settings,
    world.turns,
    { uuid: () => `INTERNAL-ID-${++ids}` },
    { now: () => Date.parse("2026-01-02T00:00:00.000Z") },
  );
  const read = new ReadChannelUseCase(find, world.repo, world.turns);
  const takeStep = new TakeStepUseCase(find, world.repo);
  let turns = 0;
  /** A new context is a new turn. */
  const turn = (task = "a", agent = "worker") =>
    ({
      spec: { id: agent },
      trigger: { id: `m${++turns}`, thread: `task:${task}` },
      thread: { tainted: false },
      outgoing: [],
      givenReads: new Map<string, number>(),
      taskOps: [] as unknown[],
      features: { channels: { find, post, read, takeStep } },
    }) as unknown as ChainContext;
  const prepare = async (ctx: ChainContext, args: Args) => {
    const made = CHANNEL_TOOL.toAction({ id: "c", name: "channel", args });
    if ("error" in made) throw new Error(made.error);
    const prepared = await CHANNEL_TOOL.prepare!(made.action, ctx);
    if ("error" in prepared) throw new Error(prepared.error);
    return prepared.action;
  };
  const call = async (ctx: ChainContext, args: Args) =>
    CHANNEL_TOOL.execute(await prepare(ctx, args), ctx, {} as never, {}) as
      | string
      | Promise<string>;
  const term = async (ctx: ChainContext, args: Args) =>
    CHANNEL_TOOL.term(await prepare(ctx, args), {} as never);
  return { world, find, takeStep, turn, call, term };
}

const errorOf = (args: Args): string => {
  const made = CHANNEL_TOOL.toAction({ id: "c", name: "channel", args });
  return "error" in made ? made.error : "";
};

const lineWith = (answer: string, mention: string) =>
  answer.split("\n").find((line) => line.includes(mention)) ?? "";

describe("channel tool: arguments", () => {
  it("accepts post, reply, read and thread, and ignores null fields", () => {
    for (const args of [
      { action: "post", text: "hi", channel: CHANNEL },
      { action: "reply", to: 1, text: "hi", channel: CHANNEL },
      { action: "read", all: true, channel: CHANNEL },
      { action: "thread", id: 1, channel: CHANNEL },
      { action: "read", all: null, to: null, text: null, id: null },
    ]) {
      const made = CHANNEL_TOOL.toAction({ id: "c", name: "channel", args });
      expect(made).toHaveProperty("action.kind", "channel");
    }
  });

  it("names the four actions for an unknown or missing action", () => {
    expect(errorOf({ action: "delete" })).toContain(
      "post, reply, read, thread",
    );
    expect(errorOf({})).toContain("post, reply, read, thread");
  });

  it("refuses missing and badly typed fields by name", () => {
    expect(errorOf({ action: "post" })).toMatch(/\btext\b/);
    expect(errorOf({ action: "reply", to: 0, text: "x" })).toMatch(/\bto\b/);
    expect(errorOf({ action: "reply", to: 1.5, text: "x" })).toMatch(/\bto\b/);
    expect(errorOf({ action: "thread" })).toMatch(/\bid\b/);
    expect(errorOf({ action: "thread", id: 0 })).toMatch(/\bid\b/);
    expect(errorOf({ action: "read", all: "yes" })).toMatch(/\ball\b/);
  });

  it("reports all problems at once, fields of other actions included", () => {
    const foreign = errorOf({ action: "read", text: "x", to: 1 });
    expect(foreign).toMatch(/\btext\b/);
    expect(foreign).toMatch(/\bto\b/);
    const empty = errorOf({ action: "reply" });
    expect(empty).toMatch(/\bto\b/);
    expect(empty).toMatch(/\btext\b/);
  });
});

describe("channel tool: post and reply", () => {
  it("answers the number of the message, never its internal id", async () => {
    const { turn, call } = setup();
    const ctx = turn();
    const posted = await call(ctx, { action: "post", text: "hello" });
    const replied = await call(ctx, { action: "reply", to: 1, text: "more" });
    expect(posted).toContain("Message 1");
    expect(replied).toContain("Message 2");
    expect(posted + replied).not.toContain("INTERNAL-ID");
  });

  it("says for each mention what state it reaches", async () => {
    const { world, turn, call } = setup();
    const mention = async (name: string) =>
      lineWith(
        await call(turn(), { action: "post", text: `${name} look` }),
        name,
      );
    world.set("b", { state: "working" });
    expect(await mention("@writer")).toContain("idle");
    world.running.add("b");
    expect(await mention("@writer")).toContain("running");
    expect(await mention("@spare")).toContain("not started");
    world.out.add("writer");
    expect(await mention("@writer")).toContain("takes no part");
  });

  it("says that an ended task is reached with update_task", async () => {
    const { world, turn, call } = setup();
    world.set("b", { state: "completed" });
    const answer = await call(turn(), { action: "post", text: "@writer look" });
    expect(lineWith(answer, "@writer")).toContain("ended");
    expect(answer).toContain("update_task");
  });

  it("warns about an unknown mention", async () => {
    const { turn, call } = setup();
    const answer = await call(turn(), { action: "post", text: "@nobody look" });
    expect(answer).toContain("@nobody");
  });

  it("knows a task created in this turn", async () => {
    const { turn, call } = setup();
    const ctx = turn("lead", "boss");
    (ctx.taskOps as unknown[]).push({
      op: "create",
      id: "t_new",
      agent: "writer",
    });
    const answer = await call(ctx, { action: "post", text: "@t_new look" });
    expect(lineWith(answer, "@t_new")).toContain("not started");
  });

  it("rejects a reply to an unknown number", async () => {
    const { turn, call } = setup();
    await expect(
      call(turn(), { action: "reply", to: 9, text: "x" }),
    ).rejects.toThrow(UnknownPostError);
  });
});

describe("channel tool: read and thread", () => {
  it("reads pending messages once, then says nothing is new", async () => {
    const { world, turn, call } = setup();
    await world.seed("b", "first line\nsecond line");
    const ctx = turn();
    const first = await call(ctx, { action: "read" });
    expect(first).toContain("Message 1, from");
    expect(first).toContain("first line");
    expect(first).toContain("second line");
    const second = await call(ctx, { action: "read" });
    expect(second).toContain("Nothing new");
    expect(second).toContain("Nobody waits");
    await world.seed("b", "fresh news");
    expect(await call(ctx, { action: "read" })).toContain("fresh news");
  });

  it("gives a thread and read all once in a turn, and again in a new one", async () => {
    const { world, turn, call } = setup();
    await world.seed("b", "the post");
    const ctx = turn();
    for (const args of [
      { action: "thread", id: 1 },
      { action: "read", all: true },
    ]) {
      await call(ctx, args);
      expect(await call(ctx, args)).toContain("Nothing new");
    }
    expect(await call(turn(), { action: "thread", id: 1 })).toContain(
      "the post",
    );
  });

  it("keeps what a turn was given on the turn context, not on outgoing", async () => {
    const { world, turn, call } = setup();
    await world.seed("b", "the post");
    const ctx = turn();
    const args = { action: "read", all: true };
    expect(await call(ctx, args)).toContain("the post");
    ctx.outgoing = [];
    expect(await call(ctx, args)).toContain("Nothing new");
  });

  it("records the trigger message and its attempt as the read context", async () => {
    const { world, turn, call } = setup();
    await world.seed("b", "the post");
    const ctx = turn();
    world.attempts.set(ctx.trigger.id, 3);
    await call(ctx, { action: "read" });
    expect(await world.repo.readState(CHANNEL, "a")).toMatchObject({
      context: `${ctx.trigger.id}:3`,
    });
  });

  it("limits read all to the newest and leaves older unread ones unread", async () => {
    const { world, turn, call } = setup();
    // Three authors: a task makes at most 10 posts.
    for (let i = 0; i < 30; i += 1) {
      const author = ["b", "lead", "sub"][i % 3] as string;
      await world.seed(author, "x".repeat(1000));
    }
    const ctx = turn();
    const all = await call(ctx, { action: "read", all: true });
    expect(all.length).toBeLessThanOrEqual(9000);
    expect(all).toContain("Message 30,");
    expect(all).not.toContain("Message 1,");
    expect(all).toMatch(/older/i);
    expect(all).toMatch(/not listed/i);
    expect(all).toContain("thread");
    expect(await call(ctx, { action: "read" })).toContain("Message 1,");
  });
});

describe("channel tool: taint", () => {
  const SECRET = "SECRETHEAD\nSECRETBODY";

  it.each([
    ["read", { action: "read" }, [true], 1],
    ["read all", { action: "read", all: true }, [true], 1],
    ["thread", { action: "thread", id: 1 }, [true], 1],
    ["a clean reply's thread", { action: "thread", id: 2 }, [true, false], 1],
    ["a tainted reply", { action: "thread", id: 1 }, [false, true], 2],
  ])("does not show tainted text: %s", async (_, args, taints, hidden) => {
    const { world, turn, call } = setup();
    let post: string | undefined;
    for (const tainted of taints) {
      const message = await world.seed("b", tainted ? SECRET : "clean text", {
        tainted,
        ...(post !== undefined && { replyTo: post }),
      });
      post ??= message.id;
    }
    const answer = await call(turn(), args);
    expect(answer).not.toContain("SECRET");
    expect(answer).toContain(`Message ${hidden}`);
    expect(answer).toContain("tainted");
    expect(answer).toContain("not shown");
  });

  it("does not show tainted text in the answers of post and reply", async () => {
    const { world, turn, call } = setup();
    await world.seed("b", `@worker ${SECRET}`, { tainted: true });
    const ctx = turn();
    const posted = await call(ctx, { action: "post", text: "ok" });
    const replied = await call(ctx, { action: "reply", to: 1, text: "ok" });
    expect(posted + replied).not.toContain("SECRET");
  });

  it("lists a tainted message a step announced, once in each turn", async () => {
    const { world, takeStep, turn, call } = setup();
    await world.seed("b", "@worker SECRET", { tainted: true });
    const ctx = turn();
    await takeStep.execute(
      new TakeStepCommand("a", { context: "m1:0", turn: "t", toolCall: 0 }),
    );
    const first = await call(ctx, { action: "read" });
    expect(first).toContain("Message 1");
    expect(first).toContain("tainted");
    expect(first).toContain("not shown");
    expect(first).not.toContain("SECRET");
    expect(first).not.toContain("Nothing new");
    expect(await call(ctx, { action: "read" })).toContain("Nothing new");
    expect(await call(turn(), { action: "read" })).toContain("Message 1");
  });
});

describe("channel tool: channels", () => {
  it("asks which channel when a task is in two", async () => {
    const { world, turn, call } = setup();
    await world.seed("sub", "own post", { channel: "task:sub" });
    const ctx = turn("sub", "head");
    for (const args of [
      { action: "reply", to: 1, text: "x" },
      { action: "thread", id: 1 },
    ]) {
      const said = await call(ctx, args).catch((e: Error) => e.message);
      expect(said).toContain("task:sub");
      expect(said).toContain("task:lead");
    }
    const named = { channel: "task:sub" };
    expect(
      await call(ctx, { action: "reply", to: 1, text: "x", ...named }),
    ).toContain("Message 2");
    expect(
      await call(turn("sub", "head"), { action: "thread", id: 1, ...named }),
    ).toContain("own post");
  });

  it("posts to its own channel by default and read mentions the other", async () => {
    const { world, turn, call } = setup();
    const ctx = turn("sub", "head");
    await call(ctx, { action: "post", text: "to my team" });
    expect(await world.repo.messages("task:sub")).toHaveLength(1);
    expect(await call(ctx, { action: "read" })).toContain("task:lead");
  });

  it("refuses a task with no channel", async () => {
    const { world, turn, call } = setup();
    world.add("alone", "worker");
    await expect(call(turn("alone"), { action: "read" })).rejects.toThrow(
      ChannelRefusedError,
    );
  });
});

describe("channel tool: gate term", () => {
  it("gives the operation, the owner and whether it is tainted", async () => {
    const { world, turn, term } = setup();
    expect(await term(turn(), { action: "post", text: "x" })).toEqual([
      "channel",
      "post",
      ["lead", "boss", "clean"],
    ]);
    await world.seed("b", "bad", { tainted: true });
    for (const args of [{ action: "thread", id: 1 }, { action: "read" }]) {
      expect(await term(turn(), args)).toEqual([
        "channel",
        args.action,
        ["lead", "boss", "tainted"],
      ]);
    }
    expect(await world.repo.readState(CHANNEL, "a")).toBeNull();
  });

  it("gives none for a task with no channel", async () => {
    const { world, turn, term } = setup();
    world.add("alone", "worker");
    expect(await term(turn("alone"), { action: "read" })).toEqual([
      "channel",
      "read",
      ["none", "none", "clean"],
    ]);
  });
});

describe("channel tool: offering", () => {
  const offers = (optedIn?: () => boolean) => {
    const { world, find } = setup();
    world.add("alone", "worker");
    const Reader = RegistryToolOfferReader as unknown as new (
      ...args: unknown[]
    ) => RegistryToolOfferReader;
    const reader = new Reader({}, optedIn, { channels: { find } });
    const offered = (thread = "task:a", agent = "worker") =>
      reader.isOffered("channel", { agent, thread });
    return { world, offered };
  };

  it("is a registered opt-in tool outside the bus tools", () => {
    expect(registry.tools.get("channel")).toMatchObject({
      feature: "channels",
      execute: CHANNEL_TOOL.execute,
    });
    expect(CHANNEL_TOOL.optIn).toBe(true);
    const listed = agentToolSpecs({ id: "worker" } as never);
    expect(listed.map((t) => t.name)).not.toContain("channel");
  });

  it("is offered only to an opted-in agent in its task with a channel", () => {
    const { world, offered } = offers(() => true);
    expect(offered()).toBe(true);
    expect(offered("t1")).toBe(false);
    expect(offered("task:alone")).toBe(false);
    expect(offered("task:a", "writer")).toBe(false);
    world.out.add("worker");
    expect(offered()).toBe(false);
    expect(offers().offered()).toBe(false);
  });
});
