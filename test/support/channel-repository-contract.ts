// The contract of `ChannelRepository`, for the in-memory fake and for SQLite.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChannelLimitError } from "../../src/features/channels/domain/errors/channel-limit.error.ts";
import { Channel } from "../../src/features/channels/domain/model/channel.ts";
import {
  ChannelMessage,
  type NewChannelMessage,
  POSTS_PER_CHANNEL,
  POSTS_PER_TASK,
  REPLIES_PER_TASK,
} from "../../src/features/channels/domain/model/channel-message.ts";
import type { ReadState } from "../../src/features/channels/domain/model/pending.ts";
import type {
  ChannelRepository,
  NewPost,
} from "../../src/features/channels/ports/out/channel.repository.ts";

type Store = { repo: ChannelRepository; close: () => void };

const channel = Channel.of({ kind: "task", taskId: "owner" });
const other = Channel.of({ kind: "run", runId: "r1" });

let made = 0;

type Fields = Partial<Omit<NewChannelMessage, "channelId">> & {
  channel?: Channel;
  trigger?: string;
};

/** A new post, with an id, a text and a trigger of its own unless given. */
function newPost(fields: Fields = {}): NewPost {
  made += 1;
  const {
    channel: to = channel,
    trigger = `trigger-${made}`,
    ...rest
  } = fields;
  return {
    channel: to,
    trigger,
    message: ChannelMessage.create({
      id: `m-${made}`,
      channelId: to.id,
      replyTo: null,
      authorTaskId: "t1",
      authorAgent: "builder",
      text: `Message ${made}`,
      tainted: false,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, made)).toISOString(),
      ...rest,
    }),
  };
}

/** The same post, as a turn that runs again makes it. */
function runAgain(post: NewPost): NewPost {
  made += 1;
  return {
    ...post,
    message: {
      ...post.message,
      id: `m-${made}`,
      createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, made)).toISOString(),
    },
  };
}

const state: ReadState = {
  context: "session-1",
  given: 4,
  before: 2,
  shown: 3,
  replies: 1,
  repliesRead: 1,
  delivery: 5,
  line: { turn: "t1", toolCall: 3 },
};

const next: ReadState = { ...state, context: "session-2", given: 9 };

export function channelRepositoryContract(
  name: string,
  make: () => Store,
): void {
  describe(`${name} as a ChannelRepository`, () => {
    let store: Store;
    let repo: ChannelRepository;

    beforeEach(() => {
      store = make();
      repo = store.repo;
    });

    afterEach(() => {
      store?.close();
    });

    const seqs = async (channelId = channel.id) =>
      (await repo.messages(channelId)).map((m) => m.seq);

    const postsBy = async (
      authorTaskId: string,
      count: number,
      to: Channel = channel,
    ) => {
      const posts: NewPost[] = [];
      for (let i = 0; i < count; i += 1) {
        const post = newPost({ authorTaskId, channel: to });
        await repo.post(post);
        posts.push(post);
      }
      return posts;
    };

    describe("post", () => {
      it("gives the first message of a channel number 1 and returns all of it", async () => {
        for (const [to, tainted] of [
          [channel, true],
          [other, false],
        ] as const) {
          const post = newPost({ channel: to, tainted });
          const expected = { ...post.message, seq: 1 };

          expect(await repo.post(post)).toEqual({
            message: expected,
            repeated: false,
          });
          expect(await repo.messages(to.id)).toEqual([expected]);
        }
      });

      it("numbers the messages of each channel apart", async () => {
        const first = await repo.post(newPost());
        const second = await repo.post(newPost());
        const elsewhere = await repo.post(newPost({ channel: other }));

        expect(first.message.seq).toBe(1);
        expect(second.message.seq).toBe(2);
        expect(elsewhere.message.seq).toBe(1);
      });

      it("stores a reply with its post and the next number", async () => {
        const { message: target } = await repo.post(newPost());
        const reply = newPost({ replyTo: target.id, authorTaskId: "t2" });

        const stored = await repo.post(reply);

        expect(stored.message).toEqual({ ...reply.message, seq: 2 });
        expect((await repo.messages(channel.id))[1]).toEqual(stored.message);
      });

      it("gives concurrent posts distinct numbers without holes", async () => {
        const stored = await Promise.all(
          Array.from({ length: 20 }, (_, i) =>
            repo.post(newPost({ authorTaskId: `t${i}` })),
          ),
        );

        const numbers = Array.from({ length: 20 }, (_, i) => i + 1);
        expect(stored.map((s) => s.message.seq).sort((a, b) => a - b)).toEqual(
          numbers,
        );
        expect(await seqs()).toEqual(numbers);
      });
    });

    describe("a turn that runs again", () => {
      it("is answered with the stored post and stores nothing", async () => {
        const post = newPost();
        const first = await repo.post(post);

        expect(await repo.post(runAgain(post))).toEqual({
          message: first.message,
          repeated: true,
        });
        expect(await repo.messages(channel.id)).toEqual([first.message]);
      });

      it("is answered with the stored reply and stores nothing", async () => {
        const { message: target } = await repo.post(newPost());
        const reply = newPost({ replyTo: target.id });
        const first = await repo.post(reply);

        expect(await repo.post(runAgain(reply))).toEqual({
          message: first.message,
          repeated: true,
        });
        expect(await seqs()).toEqual([1, 2]);
      });

      it.each(["trigger", "text", "replyTo", "authorTaskId", "channel"])(
        "stores a new message when the %s differs",
        async (field) => {
          const { message: target } = await repo.post(newPost());
          const post = newPost();
          await repo.post(post);
          const again = runAgain(post);
          const changed: Record<string, NewPost> = {
            trigger: { ...again, trigger: "another-trigger" },
            text: {
              ...again,
              message: { ...again.message, text: "Another text" },
            },
            replyTo: {
              ...again,
              message: { ...again.message, replyTo: target.id },
            },
            authorTaskId: {
              ...again,
              message: { ...again.message, authorTaskId: "t2" },
            },
            channel: {
              ...again,
              channel: other,
              message: { ...again.message, channelId: other.id },
            },
          };
          const differing = changed[field] as NewPost;

          const stored = await repo.post(differing);

          expect(stored.repeated).toBe(false);
          expect(stored.message.id).toBe(differing.message.id);
          const all = [
            ...(await repo.messages(channel.id)),
            ...(await repo.messages(other.id)),
          ];
          expect(all).toHaveLength(3);
        },
      );
    });

    describe("limits", () => {
      it("refuses one post more than a task may make, counted in all channels", async () => {
        await postsBy("t1", POSTS_PER_TASK - 1);
        await postsBy("t1", 1, other);

        await expect(repo.post(newPost())).rejects.toThrow(ChannelLimitError);
        await expect(repo.post(newPost({ channel: other }))).rejects.toThrow(
          ChannelLimitError,
        );
      });

      it("refuses one reply more than a task may make, counted in all channels", async () => {
        const { message: here } = await repo.post(
          newPost({ authorTaskId: "t2" }),
        );
        const { message: there } = await repo.post(
          newPost({ authorTaskId: "t2", channel: other }),
        );
        for (let i = 0; i < REPLIES_PER_TASK - 1; i += 1) {
          await repo.post(newPost({ replyTo: here.id }));
        }
        await repo.post(newPost({ replyTo: there.id, channel: other }));

        await expect(repo.post(newPost({ replyTo: here.id }))).rejects.toThrow(
          ChannelLimitError,
        );
      });

      it("does not count replies as posts", async () => {
        const { message: target } = await repo.post(
          newPost({ authorTaskId: "t2" }),
        );
        for (let i = 0; i < POSTS_PER_TASK; i += 1) {
          await repo.post(newPost({ replyTo: target.id }));
        }

        expect((await repo.post(newPost())).repeated).toBe(false);
      });

      it("lets another task post when one has made its posts", async () => {
        await postsBy("t1", POSTS_PER_TASK);

        const stored = await repo.post(newPost({ authorTaskId: "t2" }));

        expect(stored.message.seq).toBe(POSTS_PER_TASK + 1);
      });

      it("refuses one post more than a channel holds, but not a reply", async () => {
        for (let i = 0; i < POSTS_PER_CHANNEL / POSTS_PER_TASK; i += 1) {
          await postsBy(`t${i}`, POSTS_PER_TASK);
        }

        await expect(
          repo.post(newPost({ authorTaskId: "late" })),
        ).rejects.toThrow(ChannelLimitError);
        const [target] = await repo.messages(channel.id, { limit: 1 });
        const reply = await repo.post(
          newPost({ authorTaskId: "late", replyTo: target?.id ?? "" }),
        );
        expect(reply.message.seq).toBe(POSTS_PER_CHANNEL + 1);
      });

      it("does not store a refused message or use up its number", async () => {
        await postsBy("t1", POSTS_PER_TASK);
        await expect(repo.post(newPost())).rejects.toThrow(ChannelLimitError);

        expect(await repo.messages(channel.id)).toHaveLength(POSTS_PER_TASK);
        const stored = await repo.post(newPost({ authorTaskId: "t2" }));
        expect(stored.message.seq).toBe(POSTS_PER_TASK + 1);
      });

      it("answers a repeated post at the limit with the stored one", async () => {
        const posts = await postsBy("t1", POSTS_PER_TASK);
        const last = posts.at(-1) as NewPost;

        expect(await repo.post(runAgain(last))).toEqual({
          message: { ...last.message, seq: POSTS_PER_TASK },
          repeated: true,
        });
      });
    });

    describe("messages", () => {
      it("has none for an unknown channel", async () => {
        expect(await repo.messages("task:unknown")).toEqual([]);
      });

      it("gives them by their number, in the asked page", async () => {
        await postsBy("t1", 5);
        await postsBy("t1", 1, other);
        const page = async (query: { after?: number; limit?: number }) =>
          (await repo.messages(channel.id, query)).map((m) => m.seq);

        expect(await seqs()).toEqual([1, 2, 3, 4, 5]);
        expect(await page({ after: 2 })).toEqual([3, 4, 5]);
        expect(await page({ limit: 2 })).toEqual([1, 2]);
        expect(await page({ after: 1, limit: 2 })).toEqual([2, 3]);
      });
    });

    describe("read state", () => {
      beforeEach(async () => {
        await repo.post(newPost());
        await repo.post(newPost({ channel: other }));
      });

      it("is null before anything was saved", async () => {
        expect(await repo.readState(channel.id, "t2")).toBeNull();
      });

      it.each([
        ["without a delivery and a line", { delivery: null, line: null }],
        [
          "with a delivery and a line",
          { delivery: 5, line: { turn: "t1", toolCall: 3 } },
        ],
      ])("is returned as it was saved, %s", async (_name, fields) => {
        const saved = { ...state, ...fields };

        expect(await repo.saveReadState(channel.id, "t2", saved, null)).toBe(
          true,
        );
        expect(await repo.readState(channel.id, "t2")).toEqual(saved);
      });

      it("is not saved as the first one when one is stored", async () => {
        await repo.saveReadState(channel.id, "t2", state, null);

        expect(await repo.saveReadState(channel.id, "t2", next, null)).toBe(
          false,
        );
        expect(await repo.readState(channel.id, "t2")).toEqual(state);
      });

      it.each([
        ["a line", state],
        ["no delivery and no line", { ...state, delivery: null, line: null }],
      ])(
        "is replaced when `was` is what is stored, with %s",
        async (_n, was) => {
          await repo.saveReadState(channel.id, "t2", was, null);

          expect(await repo.saveReadState(channel.id, "t2", next, was)).toBe(
            true,
          );
          expect(await repo.readState(channel.id, "t2")).toEqual(next);
        },
      );

      const line = { turn: "t1", toolCall: 3 };
      const empty: ReadState = { ...state, delivery: null, line: null };

      it.each<[string, ReadState, ReadState]>([
        ["context", state, { ...state, context: "session-0" }],
        ["given", state, { ...state, given: 3 }],
        ["before", state, { ...state, before: 1 }],
        ["shown", state, { ...state, shown: 2 }],
        ["replies", state, { ...state, replies: 0 }],
        ["replies read", state, { ...state, repliesRead: 0 }],
        ["delivery", state, { ...state, delivery: 6 }],
        ["delivery, null for a number", state, { ...state, delivery: null }],
        ["delivery, a number for null", empty, { ...empty, delivery: 0 }],
        ["line.turn", state, { ...state, line: { ...line, turn: "t0" } }],
        ["line.toolCall", state, { ...state, line: { ...line, toolCall: 2 } }],
        ["line, null for an object", state, { ...state, line: null }],
        ["line, an object for null", empty, { ...empty, line }],
      ])(
        "is not replaced when `was` differs in %s",
        async (_n, stored, was) => {
          await repo.saveReadState(channel.id, "t2", stored, null);

          expect(await repo.saveReadState(channel.id, "t2", next, was)).toBe(
            false,
          );
          expect(await repo.readState(channel.id, "t2")).toEqual(stored);
        },
      );

      it("is not saved when `was` is given and nothing is stored", async () => {
        expect(await repo.saveReadState(channel.id, "t2", next, state)).toBe(
          false,
        );
        expect(await repo.readState(channel.id, "t2")).toBeNull();
      });

      it("is kept apart per channel and per instance", async () => {
        await repo.saveReadState(channel.id, "t2", state, null);

        expect(await repo.readState(other.id, "t2")).toBeNull();
        expect(await repo.readState(channel.id, "t3")).toBeNull();
        expect(await repo.saveReadState(other.id, "t2", next, null)).toBe(true);
        expect(await repo.saveReadState(channel.id, "t3", next, null)).toBe(
          true,
        );
        expect(await repo.readState(channel.id, "t2")).toEqual(state);
      });

      it("is listed for every instance of a channel, by task id", async () => {
        await repo.saveReadState(channel.id, "t3", next, null);
        await repo.saveReadState(channel.id, "t2", state, null);
        await repo.saveReadState(other.id, "t1", state, null);

        expect(await repo.readStates(channel.id)).toEqual([
          { taskId: "t2", state },
          { taskId: "t3", state: next },
        ]);
        expect(await repo.readStates("task:unknown")).toEqual([]);
      });
    });
  });
}
