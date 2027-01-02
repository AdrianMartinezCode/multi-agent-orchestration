// The contract of `ChannelRepository`, run against both stores.

import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { CHANNELS_MIGRATION } from "../../../src/features/channels/adapters/out/sqlite/migration.ts";
import { SqliteChannelRepository } from "../../../src/features/channels/adapters/out/sqlite/sqlite-channel.repository.ts";
import { channelRepositoryContract } from "../../support/channel-repository-contract.ts";
import { InMemoryChannelRepository } from "../fakes/in-memory-channel.repository.ts";

channelRepositoryContract("InMemoryChannelRepository", () => ({
  repo: new InMemoryChannelRepository(),
  close: () => {},
}));

channelRepositoryContract("SqliteChannelRepository", () => {
  const db = openDatabase(":memory:");
  CHANNELS_MIGRATION.up(db);
  return { repo: new SqliteChannelRepository(db), close: () => db.close() };
});
