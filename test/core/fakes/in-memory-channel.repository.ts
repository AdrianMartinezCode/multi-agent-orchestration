import { isDeepStrictEqual } from "node:util";
import {
  type ChannelMessage,
  checkRoom,
} from "../../../src/features/channels/domain/model/channel-message.ts";
import type { ReadState } from "../../../src/features/channels/domain/model/pending.ts";
import type {
  ChannelRepository,
  MessagePage,
  NewPost,
  StoredPost,
  StoredReadState,
} from "../../../src/features/channels/ports/out/channel.repository.ts";

type Row = { readonly message: ChannelMessage; readonly trigger: string };

export class InMemoryChannelRepository implements ChannelRepository {
  private readonly rows: Row[] = [];
  /** By channel, then by task. */
  private readonly states = new Map<string, Map<string, ReadState>>();

  async post({ channel, message, trigger }: NewPost): Promise<StoredPost> {
    const earlier = this.rows.find(
      (row) =>
        row.trigger === trigger &&
        row.message.channelId === channel.id &&
        row.message.authorTaskId === message.authorTaskId &&
        row.message.replyTo === message.replyTo &&
        row.message.text === message.text,
    );
    if (earlier !== undefined) {
      return { message: { ...earlier.message }, repeated: true };
    }
    const all = this.rows.map((row) => row.message);
    const inChannel = all.filter((m) => m.channelId === channel.id);
    const ofTask = all.filter((m) => m.authorTaskId === message.authorTaskId);
    checkRoom(message, {
      taskPosts: ofTask.filter((m) => m.replyTo === null).length,
      taskReplies: ofTask.filter((m) => m.replyTo !== null).length,
      channelPosts: inChannel.filter((m) => m.replyTo === null).length,
    });
    const stored: ChannelMessage = {
      ...message,
      channelId: channel.id,
      seq: inChannel.length + 1,
    };
    this.rows.push({ message: stored, trigger });
    return { message: { ...stored }, repeated: false };
  }

  async messages(
    channelId: string,
    page: MessagePage = {},
  ): Promise<readonly ChannelMessage[]> {
    return this.rows
      .map((row) => row.message)
      .filter((m) => m.channelId === channelId && m.seq > (page.after ?? 0))
      .slice(0, page.limit)
      .map((m) => ({ ...m }));
  }

  async readState(
    channelId: string,
    taskId: string,
  ): Promise<ReadState | null> {
    return structuredClone(this.states.get(channelId)?.get(taskId) ?? null);
  }

  async readStates(channelId: string): Promise<readonly StoredReadState[]> {
    return [...(this.states.get(channelId) ?? [])]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([taskId, state]) => ({ taskId, state: structuredClone(state) }));
  }

  async saveReadState(
    channelId: string,
    taskId: string,
    next: ReadState,
    was: ReadState | null,
  ): Promise<boolean> {
    const ofChannel = this.states.get(channelId) ?? new Map();
    if (!isDeepStrictEqual(ofChannel.get(taskId) ?? null, was)) return false;
    ofChannel.set(taskId, structuredClone(next));
    this.states.set(channelId, ofChannel);
    return true;
  }
}
