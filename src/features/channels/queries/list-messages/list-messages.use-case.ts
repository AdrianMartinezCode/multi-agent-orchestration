// `list-messages`: the messages of a channel for people, in pages, with who has
// read up to where and which posts are from tasks that did not succeed.
import type { FindTaskChainPort } from "../../../../core/task/ports/in/find-task-chain.port.ts";
import { FindTaskChainQuery } from "../../../../core/task/queries/find-task-chain/find-task-chain.query.ts";
import type {
  ListMessagesPort,
  MessageList,
} from "../../ports/in/list-messages.port.ts";
import type { ChannelRepository } from "../../ports/out/channel.repository.ts";
import type { ListMessagesQuery } from "./list-messages.query.ts";

const PAGE_SIZE = 50;

export class ListMessagesUseCase implements ListMessagesPort {
  constructor(
    private readonly channels: Pick<
      ChannelRepository,
      "messages" | "readStates"
    >,
    private readonly findTaskChain: FindTaskChainPort,
  ) {}

  async execute({ channelId, page }: ListMessagesQuery): Promise<MessageList> {
    const messages = await this.channels.messages(channelId, {
      limit: PAGE_SIZE,
      ...page,
    });
    const states = await this.channels.readStates(channelId);
    const posts = messages.filter((message) => message.replyTo === null);
    const failed = new Set(
      [...new Set(posts.map((post) => post.authorTaskId))].filter((id) => {
        const [task] = this.findTaskChain.execute(new FindTaskChainQuery(id));
        return task?.state === "failed" || task?.state === "canceled";
      }),
    );
    return {
      messages,
      readers: states.map(({ taskId, state }) => ({
        taskId,
        given: state.given,
      })),
      failedPosts: posts
        .filter((post) => failed.has(post.authorTaskId))
        .map((post) => post.seq),
    };
  }
}
