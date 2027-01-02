// Channels (ADR 0228): shared places where the instances of one piece of work
// post messages. Their store, use cases and the tool `channel`; no prompt or
// page yet.
import type { CheckAgentExistsPort } from "../../core/agent/ports/in/check-agent-exists.port.ts";
import type { ListTeamsPort } from "../../core/agent/ports/in/list-teams.port.ts";
import type { Clock } from "../../core/shared/clock.ts";
import type { EventPublisher } from "../../core/shared/event.publisher.ts";
import type { IdGenerator } from "../../core/shared/id.generator.ts";
import type { FindTaskChainPort } from "../../core/task/ports/in/find-task-chain.port.ts";
import type { ListSubtasksPort } from "../../core/task/ports/in/list-subtasks.port.ts";
import { defineFeature } from "../adapter-types.ts";
import type { FeatureRepositories } from "../types.ts";
import { CHANNEL_TOOL } from "./adapters/in/turn/channel.tool.ts";
import { CHANNELS_MIGRATION } from "./adapters/out/sqlite/migration.ts";
import { SqliteChannelRepository } from "./adapters/out/sqlite/sqlite-channel.repository.ts";
import { PostMessageUseCase } from "./commands/post-message/post-message.use-case.ts";
import { ReadChannelUseCase } from "./commands/read-channel/read-channel.use-case.ts";
import { TakeStepUseCase } from "./commands/take-step/take-step.use-case.ts";
import {
  CHANNEL_FIELD,
  CHANNEL_TEAM_FIELD,
} from "./domain/model/channel-setting.ts";
import type { FindChannelsPort } from "./ports/in/find-channels.port.ts";
import type { ListMessagesPort } from "./ports/in/list-messages.port.ts";
import type { PostMessagePort } from "./ports/in/post-message.port.ts";
import type { ReadChannelPort } from "./ports/in/read-channel.port.ts";
import type { TakeStepPort } from "./ports/in/take-step.port.ts";
import type { ChannelRepository } from "./ports/out/channel.repository.ts";
import type { ChannelSettingReader } from "./ports/out/channel-setting.reader.ts";
import type { RunningTurnsReader } from "./ports/out/running-turns.reader.ts";
import { FindChannelsUseCase } from "./queries/find-channels/find-channels.use-case.ts";
import { ListMessagesUseCase } from "./queries/list-messages/list-messages.use-case.ts";

export type ChannelUseCases = {
  find: FindChannelsPort;
  post: PostMessagePort;
  takeStep: TakeStepPort;
  read: ReadChannelPort;
  list: ListMessagesPort;
};

declare module "../types.ts" {
  interface FeatureRepositories {
    channels: ChannelRepository;
  }
  interface FeatureUseCases {
    channels: ChannelUseCases;
  }
}

/** The channel use cases, built once per process. */
export function channelModule({
  store,
  settings,
  turns,
  findTaskChain,
  listSubtasks,
  listTeams,
  checkAgentExists,
  ids,
  clock,
  events,
}: {
  store: Pick<FeatureRepositories, "channels">;
  settings: ChannelSettingReader;
  turns: RunningTurnsReader;
  findTaskChain: FindTaskChainPort;
  listSubtasks: ListSubtasksPort;
  listTeams: ListTeamsPort;
  checkAgentExists: CheckAgentExistsPort;
  ids: IdGenerator;
  clock: Clock;
  events?: EventPublisher | undefined;
}): ChannelUseCases {
  const { channels } = store;
  const find = new FindChannelsUseCase(
    findTaskChain,
    listSubtasks,
    listTeams,
    settings,
  );
  return {
    find,
    post: new PostMessageUseCase(
      find,
      channels,
      checkAgentExists,
      settings,
      turns,
      ids,
      clock,
      events,
    ),
    takeStep: new TakeStepUseCase(find, channels),
    read: new ReadChannelUseCase(find, channels, turns),
    list: new ListMessagesUseCase(channels, findTaskChain),
  };
}

export const channels = defineFeature({
  id: "channels",
  // `channel:` in agent.md and team.md (docs/plan/channels/c2-tool.md).
  frontmatter: [CHANNEL_FIELD],
  teamFrontmatter: [CHANNEL_TEAM_FIELD],
  tools: [CHANNEL_TOOL],
  // docs/plan/channels/c1-store.md.
  migrations: [CHANNELS_MIGRATION],
  stores: (db) => ({ channels: new SqliteChannelRepository(db) }),
});
