// `post-message`: stores a post or a reply at once, and says whom each of its
// mentions reaches.
import type { CheckAgentExistsPort } from "../../../../core/agent/ports/in/check-agent-exists.port.ts";
import { CheckAgentExistsQuery } from "../../../../core/agent/queries/check-agent-exists/check-agent-exists.query.ts";
import type { Clock } from "../../../../core/shared/clock.ts";
import type { EventPublisher } from "../../../../core/shared/event.publisher.ts";
import type { IdGenerator } from "../../../../core/shared/id.generator.ts";
import { Task } from "../../../../core/task/domain/model/task.ts";
import { ChannelRefusedError } from "../../domain/errors/channel-refused.error.ts";
import { UnknownPostError } from "../../domain/errors/unknown-post.error.ts";
import { ChannelMessage } from "../../domain/model/channel-message.ts";
import type { JoinedChannel } from "../../domain/model/membership.ts";
import { mentionsIn } from "../../domain/model/mention.ts";
import { type MentionReach, reachOf } from "../../domain/model/reach.ts";
import type { FindChannelsPort } from "../../ports/in/find-channels.port.ts";
import type {
  PostedMessage,
  PostMessagePort,
} from "../../ports/in/post-message.port.ts";
import type { ChannelRepository } from "../../ports/out/channel.repository.ts";
import type { ChannelSettingReader } from "../../ports/out/channel-setting.reader.ts";
import type { RunningTurnsReader } from "../../ports/out/running-turns.reader.ts";
import { FindChannelsQuery } from "../../queries/find-channels/find-channels.query.ts";
import type { PostMessageCommand } from "./post-message.command.ts";

export class PostMessageUseCase implements PostMessagePort {
  constructor(
    private readonly findChannels: FindChannelsPort,
    private readonly channels: Pick<ChannelRepository, "messages" | "post">,
    private readonly checkAgentExists: CheckAgentExistsPort,
    private readonly settings: ChannelSettingReader,
    private readonly turns: RunningTurnsReader,
    private readonly ids: Pick<IdGenerator, "uuid">,
    private readonly clock: Pick<Clock, "now">,
    private readonly events?: EventPublisher,
  ) {}

  async execute(command: PostMessageCommand): Promise<PostedMessage> {
    const { by, to } = command;
    const channelId = this.openChannel(by.taskId, to.channel).channel.id;
    const replyTo = await this.postNumbered(channelId, to.replyTo);
    // Read again: the owner may have ended during the await.
    const joined = this.openChannel(by.taskId, to.channel);
    const { channel, members } = joined;
    const author = members.find((task) => task.id === by.taskId) as Task;
    const fields = ChannelMessage.create({
      id: this.ids.uuid(),
      channelId: channel.id,
      replyTo,
      authorTaskId: by.taskId,
      authorAgent: author.agent,
      text: command.text,
      tainted: by.tainted,
      createdAt: new Date(this.clock.now()).toISOString(),
    });
    const { message, repeated } = await this.channels.post({
      channel,
      message: fields,
      trigger: by.trigger,
    });
    if (!repeated) {
      this.events?.publish({
        type: "channel_message_posted",
        channel: channel.id,
        seq: message.seq,
        task: by.taskId,
      });
    }
    return { message, repeated, reach: this.reach(command, joined) };
  }

  /**
   * The channel to post to, which its owner has not ended. `usual` says it is
   * the one the task posts to when it names none.
   */
  private openChannel(
    taskId: string,
    named?: string,
  ): JoinedChannel & { usual: boolean } {
    const { channels } = this.findChannels.execute(
      new FindChannelsQuery(taskId),
    );
    const joined = named
      ? channels.find((each) => each.channel.id === named)
      : channels[0];
    if (!joined) {
      throw new ChannelRefusedError(
        named
          ? `This task is not in channel ${named}.`
          : "This task has no channel.",
      );
    }
    if (Task.isFinal(joined.owner.state)) {
      throw new ChannelRefusedError(
        `Channel ${joined.channel.id} takes no more posts: its task has ended.`,
      );
    }
    return { ...joined, usual: joined === channels[0] };
  }

  /** The id of the post that a reply to message `seq` belongs to. */
  private async postNumbered(
    channelId: string,
    seq: number | undefined,
  ): Promise<string | null> {
    if (seq === undefined) return null;
    const [target] = await this.channels.messages(channelId, {
      after: seq - 1,
      limit: 1,
    });
    if (target?.seq !== seq) {
      throw new UnknownPostError(`The channel has no message ${seq}.`);
    }
    return ChannelMessage.postOf(target);
  }

  private reach(
    { by, text, created }: PostMessageCommand,
    { owner, members, usual }: JoinedChannel & { usual: boolean },
  ): MentionReach[] {
    const words = mentionsIn(text, by.taskId);
    const scope = {
      authorTaskId: by.taskId,
      ownerTaskId: owner.id,
      targets: [
        ...members.map(({ id, agent, state }) => ({
          taskId: id,
          agent,
          state,
          running: this.turns.runsTurn(id),
        })),
        // New subtasks are in the author's usual channel: its own, otherwise
        // the nearest above.
        ...(usual ? created : []),
      ],
      takesPart: (agent: string) => this.settings.takesPart(agent),
      agents: new Set(
        words.filter((word) =>
          this.checkAgentExists.execute(new CheckAgentExistsQuery(word)),
        ),
      ),
    };
    return words.map((word) => reachOf(word, scope));
  }
}
