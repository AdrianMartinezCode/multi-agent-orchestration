import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { ChannelMessage } from "../../domain/model/channel-message.ts";
import type { ListMessagesQuery } from "../../queries/list-messages/list-messages.query.ts";

export type MessageList = {
  readonly messages: readonly ChannelMessage[];
  /** Up to which number each instance was given the messages. */
  readonly readers: readonly {
    readonly taskId: string;
    readonly given: number;
  }[];
  /** The numbers of the posts here whose task failed or was cancelled. */
  readonly failedPosts: readonly number[];
};

export interface ListMessagesPort
  extends UseCase<ListMessagesQuery, Promise<MessageList>> {}
