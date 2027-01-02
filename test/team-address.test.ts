// A human post to team:<id> reaches the team's lead and remembers the team
// (ADR 0096), on the repo's real agents/ and teams/.

import { describe, expect, it } from "vitest";
import { EventBus } from "../src/adapters/out/memory/event-bus.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../src/adapters/out/system/ids.ts";
import { systemClock } from "../src/adapters/out/system/system-clock.ts";
import { PostHumanMessageCommand } from "../src/core/message/commands/post-human-message/post-human-message.command.ts";
import { UnknownRecipientError } from "../src/core/message/domain/errors/unknown-recipient.error.ts";
import { AGENTS } from "./definitions.ts";
import { fsProject, projectDeps } from "./support/agents.ts";
import { messageApi } from "./support/tasks.ts";


const post = (store: SqliteDatabase, to: string, body: string) =>
  messageApi({
    store,
    events: new EventBus(),
    clock: systemClock,
    ids: systemIds,
    ...projectDeps(fsProject(AGENTS)),
  }).postHumanMessage.execute(new PostHumanMessageCommand(to, body));

describe("a human post to a team", () => {
  it("queues the message for the team's lead and keeps the team", () => {
    const store = new SqliteDatabase(":memory:");
    post(store, "team:ml", "train a model");
    expect(store.claimNext()).toMatchObject({
      from: "human",
      to: "ml-planner",
      team: "ml",
      body: "train a model",
    });
    store.close();
  });

  it("throws UnknownRecipientError for an unknown team", () => {
    const store = new SqliteDatabase(":memory:");
    const refused = () => post(store, "team:nope", "hi");
    expect(refused).toThrow(UnknownRecipientError);
    expect(refused).toThrow("unknown team 'nope'");
    expect(store.claimNext()).toBeNull();
    store.close();
  });
});
