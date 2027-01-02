import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { ReadChannelCommand } from "../../commands/read-channel/read-channel.command.ts";
import type { ChannelMessage } from "../../domain/model/channel-message.ts";

export type ChannelRead = {
  readonly channelId: string;
  readonly messages: readonly ChannelMessage[];
  /** The numbers of the tainted ones: reading them taints the task. */
  readonly tainted: readonly number[];
};

export interface ReadChannelPort
  extends UseCase<ReadChannelCommand, Promise<ChannelRead>> {}
