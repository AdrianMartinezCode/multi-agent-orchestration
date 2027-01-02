// A message of a channel: a post, or a reply to one. There is one level.

import { clip } from "../../../../core/shared/clip.ts";
import { linesOf } from "../../../../core/shared/data-block.ts";
import { ChannelLimitError } from "../errors/channel-limit.error.ts";
import { InvalidChannelMessageError } from "../errors/invalid-channel-message.error.ts";

export const MESSAGE_MAX_CHARS = 1500;
export const HEADLINE_MAX_CHARS = 120;
export const POSTS_PER_TASK = 10;
export const REPLIES_PER_TASK = 20;
export const POSTS_PER_CHANNEL = 200;

export type ChannelMessage = {
  readonly id: string;
  readonly channelId: string;
  /** Its number in the channel. */
  readonly seq: number;
  /** The post it answers; null for a post. */
  readonly replyTo: string | null;
  readonly authorTaskId: string;
  readonly authorAgent: string;
  readonly text: string;
  /** Written by a tainted thread: never pushed into another's context. */
  readonly tainted: boolean;
  readonly createdAt: string; // ISO 8601
};

/** A message before the store gives it its number. */
export type NewChannelMessage = Omit<ChannelMessage, "seq">;

/** What was already posted when a new message comes. */
export type Posted = {
  readonly taskPosts: number;
  readonly taskReplies: number;
  readonly channelPosts: number;
};

const firstLine = (text: string): string => linesOf(text)[0] ?? "";

export const ChannelMessage = {
  /** Makes every new message, so the limits of its text are checked in one place. */
  create(fields: NewChannelMessage): NewChannelMessage {
    const text = fields.text.trim();
    if (text === "") {
      throw new InvalidChannelMessageError("The message is empty.");
    }
    if (text.length > MESSAGE_MAX_CHARS) {
      throw new InvalidChannelMessageError(
        `The message has ${text.length} characters, at most ${MESSAGE_MAX_CHARS}. Give longer content as a path, a branch or a commit.`,
      );
    }
    const head = firstLine(text).trimEnd().length;
    if (fields.replyTo === null && head > HEADLINE_MAX_CHARS) {
      throw new InvalidChannelMessageError(
        `The first line of a post is its headline: it has ${head} characters, at most ${HEADLINE_MAX_CHARS}. Put the rest on the next lines.`,
      );
    }
    return { ...fields, text };
  },
  /** The first line of the text; the long one of a reply is cut. */
  headline(message: Pick<ChannelMessage, "text">): string {
    return clip(firstLine(message.text), HEADLINE_MAX_CHARS);
  },
  /** The post a reply to `target` belongs to. */
  postOf(target: Pick<ChannelMessage, "id" | "replyTo">): string {
    return target.replyTo ?? target.id;
  },
};

/** Throws ChannelLimitError when `message` is one more than may be posted. */
export function checkRoom(
  message: Pick<ChannelMessage, "replyTo">,
  posted: Posted,
): void {
  if (message.replyTo !== null) {
    if (posted.taskReplies < REPLIES_PER_TASK) return;
    throw new ChannelLimitError(
      `This task has made its ${REPLIES_PER_TASK} replies.`,
    );
  }
  if (posted.taskPosts >= POSTS_PER_TASK) {
    throw new ChannelLimitError(
      `This task has made its ${POSTS_PER_TASK} posts.`,
    );
  }
  if (posted.channelPosts >= POSTS_PER_CHANNEL) {
    throw new ChannelLimitError(
      `The channel has its ${POSTS_PER_CHANNEL} posts.`,
    );
  }
}
