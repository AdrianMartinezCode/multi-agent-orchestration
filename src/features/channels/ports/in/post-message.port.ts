import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { PostMessageCommand } from "../../commands/post-message/post-message.command.ts";
import type { ChannelMessage } from "../../domain/model/channel-message.ts";
import type { MentionReach } from "../../domain/model/reach.ts";

export type PostedMessage = {
  readonly message: ChannelMessage;
  readonly repeated: boolean;
  readonly reach: readonly MentionReach[];
};

export interface PostMessagePort
  extends UseCase<PostMessageCommand, Promise<PostedMessage>> {}
