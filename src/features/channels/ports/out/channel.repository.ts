import type { Channel } from "../../domain/model/channel.ts";
import type {
  ChannelMessage,
  NewChannelMessage,
} from "../../domain/model/channel-message.ts";
import type { ReadState } from "../../domain/model/pending.ts";

export type NewPost = {
  readonly channel: Channel;
  readonly message: NewChannelMessage;
  /** The message that started the turn of the author. */
  readonly trigger: string;
};

export type StoredPost = {
  readonly message: ChannelMessage;
  /** It was stored before, by a turn that ran again. */
  readonly repeated: boolean;
};

/** A part of a channel: what comes after a number, at most `limit` messages. */
export type MessagePage = {
  readonly after?: number;
  readonly limit?: number;
};

export type StoredReadState = {
  readonly taskId: string;
  readonly state: ReadState;
};

/**
 * The messages of channels, and what each instance was given of them. Nothing is
 * deleted, and a message never changes. Each method is one whole step.
 */
export interface ChannelRepository {
  /**
   * Stores the message with the next number of its channel, and the channel with
   * its first one. When a message can be seen, every lower number of its channel
   * can too. A message with the channel, author task, trigger, post and text of
   * a stored one is not stored: the answer is the stored one. Throws
   * `ChannelLimitError` when it is one more than may be posted, where the posts
   * and replies of a task count in all channels.
   */
  post(post: NewPost): Promise<StoredPost>;
  /** By their number. Without a page, every one. */
  messages(
    channelId: string,
    page?: MessagePage,
  ): Promise<readonly ChannelMessage[]>;
  readState(channelId: string, taskId: string): Promise<ReadState | null>;
  /** Of every instance that was given something, by task id. */
  readStates(channelId: string): Promise<readonly StoredReadState[]>;
  /**
   * Stores `next` for an instance of a channel that has a message, only while
   * what is stored is still `was`, null for nothing. Says whether it did, so two
   * steps at once cannot give the same messages twice.
   */
  saveReadState(
    channelId: string,
    taskId: string,
    next: ReadState,
    was: ReadState | null,
  ): Promise<boolean>;
}
