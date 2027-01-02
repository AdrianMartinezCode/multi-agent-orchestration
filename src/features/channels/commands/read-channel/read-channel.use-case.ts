// `read-channel`: what `read` and `thread` return, stored as read so a step does
// not give it again. Tainted messages come without their text until a read can
// mark the reader's task (c2-tool.md, "Taint").
import { ChannelRefusedError } from "../../domain/errors/channel-refused.error.ts";
import { UnknownPostError } from "../../domain/errors/unknown-post.error.ts";
import {
  ChannelMessage,
  type ChannelMessage as Message,
} from "../../domain/model/channel-message.ts";
import { newestPart } from "../../domain/model/channel-text.ts";
import type { JoinedChannel } from "../../domain/model/membership.ts";
import { afterReading, unread } from "../../domain/model/pending.ts";
import { readerOf } from "../../domain/model/reader.ts";
import type { FindChannelsPort } from "../../ports/in/find-channels.port.ts";
import type {
  ChannelRead,
  ReadChannelPort,
} from "../../ports/in/read-channel.port.ts";
import type { ChannelRepository } from "../../ports/out/channel.repository.ts";
import type { RunningTurnsReader } from "../../ports/out/running-turns.reader.ts";
import { FindChannelsQuery } from "../../queries/find-channels/find-channels.query.ts";
import type { ReadChannelCommand } from "./read-channel.command.ts";

/** Another step of the instance stored first; after so often it is left. */
const ATTEMPTS = 3;

/** The post of message `seq`, with its replies. */
function threadOf(messages: readonly Message[], seq: number): Message[] {
  const target = messages.find((message) => message.seq === seq);
  if (!target) {
    throw new UnknownPostError(`The channel has no message ${seq}.`);
  }
  const post = ChannelMessage.postOf(target);
  return messages.filter((m) => ChannelMessage.postOf(m) === post);
}

export class ReadChannelUseCase implements ReadChannelPort {
  constructor(
    private readonly findChannels: FindChannelsPort,
    private readonly channels: Pick<
      ChannelRepository,
      "messages" | "readState" | "saveReadState"
    >,
    private readonly turns: Pick<RunningTurnsReader, "attemptOf">,
  ) {}

  async execute(command: ReadChannelCommand): Promise<ChannelRead> {
    const { trigger, what } = command;
    const { taskId, joined } = this.joined(command);
    // A retried turn is another context: it is told again what the dead one had.
    const context = `${trigger}:${this.turns.attemptOf(taskId, trigger)}`;
    const channelId = joined.channel.id;
    const reader = readerOf(taskId, joined);
    for (let attempt = 1; ; attempt += 1) {
      // The state first: a step stored in between then fails the compare-and-set.
      const stored = await this.channels.readState(channelId, taskId);
      const messages = await this.channels.messages(channelId);
      let seen: readonly Message[];
      if (what.thread !== undefined) seen = threadOf(messages, what.thread);
      else if (what.all) seen = newestPart(messages);
      else seen = unread(reader, context, stored, messages);
      const next = what.peek
        ? null
        : afterReading(reader, context, stored, messages, seen);
      const kept =
        !next ||
        (await this.channels.saveReadState(channelId, taskId, next, stored));
      // Reading is not refused because the state moved: it is only not stored.
      if (kept || attempt === ATTEMPTS) {
        const tainted = seen.filter((m) => m.tainted).map((m) => m.seq);
        // No tainted text leaves here: nothing marks the reader's task yet.
        const given = seen.map((m) => (m.tainted ? { ...m, text: "" } : m));
        return { channelId, messages: given, tainted };
      }
    }
  }

  private joined({ taskId, what }: ReadChannelCommand): {
    taskId: string;
    joined: JoinedChannel;
  } {
    const { channels } = this.findChannels.execute(
      new FindChannelsQuery(taskId),
    );
    const joined = what.channel
      ? channels.find((each) => each.channel.id === what.channel)
      : channels[0];
    if (taskId === null || !joined) {
      throw new ChannelRefusedError(
        what.channel
          ? `This task is not in channel ${what.channel}.`
          : "This task has no channel.",
      );
    }
    return { taskId, joined };
  }
}
