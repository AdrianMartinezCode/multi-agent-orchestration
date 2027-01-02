import { describe, expect, it } from "vitest";
import { ChannelLimitError } from "../../../src/features/channels/domain/errors/channel-limit.error.ts";
import { InvalidChannelMessageError } from "../../../src/features/channels/domain/errors/invalid-channel-message.error.ts";
import {
  ChannelMessage,
  checkRoom,
  type NewChannelMessage,
  type Posted,
} from "../../../src/features/channels/domain/model/channel-message.ts";

const fields = (over: Partial<NewChannelMessage> = {}): NewChannelMessage => ({
  id: "m_1",
  channelId: "task:t_1",
  replyTo: null,
  authorTaskId: "t_2",
  authorAgent: "builder",
  text: "hello",
  tainted: false,
  createdAt: "2027-01-02T00:00:00.000Z",
  ...over,
});

const create = (text: string, replyTo: string | null = null) =>
  ChannelMessage.create(fields({ text, replyTo }));

/** A short first line, then further lines, `length` chars in all. */
const textOfLength = (length: number) =>
  `title\n${"line of text\n".repeat(200)}`.slice(0, length - 1) + "z";

const posted = (over: Partial<Posted> = {}): Posted => ({
  taskPosts: 0,
  taskReplies: 0,
  channelPosts: 0,
  ...over,
});

const post = { replyTo: null };
const reply = { replyTo: "m_0" };

describe("ChannelMessage.create", () => {
  it("trims the text and returns the other fields unchanged", () => {
    const given = fields({ text: " \n hello\nworld \n ", tainted: true });
    expect(ChannelMessage.create(given)).toEqual({
      ...given,
      text: "hello\nworld",
    });
  });

  it.each(["", "  \n\t\r\n "])("refuses the empty text %j", (text) => {
    expect(() => create(text)).toThrow(InvalidChannelMessageError);
  });

  it.each([
    ["post", null],
    ["reply", "m_0"],
  ])("accepts a %s of 1500 chars and refuses 1501", (_kind, replyTo) => {
    expect(create(textOfLength(1500), replyTo).text).toHaveLength(1500);
    expect(() => create(textOfLength(1501), replyTo)).toThrow(
      InvalidChannelMessageError,
    );
  });

  it("accepts a post with a first line of 120 chars and refuses 121", () => {
    const text = `${"a".repeat(120)}\nbody`;
    expect(create(text).text).toBe(text);
    expect(() => create(`${"a".repeat(121)}\nbody`)).toThrow(
      InvalidChannelMessageError,
    );
  });

  it("accepts a reply with a first line of 300 chars", () => {
    const text = "a".repeat(300);
    expect(create(text, "m_0").text).toBe(text);
  });
});

describe("ChannelMessage.headline", () => {
  it.each(["\n", "\r\n", "\r", "\u2028"])(
    "is the first line only, with the line break %j",
    (eol) => {
      const text = `title${eol}body${eol}more`;
      expect(ChannelMessage.headline({ text })).toBe("title");
    },
  );

  it("cuts a first line over 120 chars to 120, ending in an ellipsis", () => {
    const text = `${"a".repeat(121)}\nbody`;
    expect(ChannelMessage.headline({ text })).toBe(`${"a".repeat(119)}…`);
  });

  it("does not cut a first line of exactly 120 chars", () => {
    const text = "a".repeat(120);
    expect(ChannelMessage.headline({ text })).toBe(text);
  });
});

describe("ChannelMessage.postOf", () => {
  it("is the id of a post", () => {
    expect(ChannelMessage.postOf({ id: "m_1", replyTo: null })).toBe("m_1");
  });

  it("is the replyTo of a reply", () => {
    expect(ChannelMessage.postOf({ id: "m_2", replyTo: "m_1" })).toBe("m_1");
  });
});

describe("checkRoom", () => {
  it("allows a task's 10th post and refuses the 11th", () => {
    expect(() => checkRoom(post, posted({ taskPosts: 9 }))).not.toThrow();
    expect(() => checkRoom(post, posted({ taskPosts: 10 }))).toThrow(
      ChannelLimitError,
    );
  });

  it("allows a channel's 200th post and refuses the 201st", () => {
    expect(() => checkRoom(post, posted({ channelPosts: 199 }))).not.toThrow();
    expect(() => checkRoom(post, posted({ channelPosts: 200 }))).toThrow(
      ChannelLimitError,
    );
  });

  it("allows a task's 20th reply and refuses the 21st", () => {
    expect(() => checkRoom(reply, posted({ taskReplies: 19 }))).not.toThrow();
    expect(() => checkRoom(reply, posted({ taskReplies: 20 }))).toThrow(
      ChannelLimitError,
    );
  });

  it("does not refuse a reply for the limits of posts", () => {
    const full = posted({ taskPosts: 10, channelPosts: 200 });
    expect(() => checkRoom(reply, full)).not.toThrow();
  });

  it("does not refuse a post for the limit of replies", () => {
    expect(() => checkRoom(post, posted({ taskReplies: 20 }))).not.toThrow();
  });
});
