import type { MessagePage } from "../../ports/out/channel.repository.ts";

export class ListMessagesQuery {
  constructor(
    readonly channelId: string,
    readonly page: MessagePage = {},
  ) {}
}
