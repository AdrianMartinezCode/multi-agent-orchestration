// A human post to team:<id> reaches the team's lead and remembers the team
// (ADR 0096), on the repo's real agents/ and teams/.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { postFromHuman, UnknownAgentError } from "../src/core/app/post.ts";

const AGENTS = join(import.meta.dirname, "..", "agents");

describe("postFromHuman to a team", () => {
  it("queues the message for the team's lead and keeps the team", () => {
    const store = new SqliteStore(":memory:");
    postFromHuman(
      store,
      fsDefinitions(AGENTS),
      { to: "team:ml", body: "train a model" },
      systemIds,
    );
    expect(store.claimNext()).toMatchObject({
      from: "human",
      to: "ml-planner",
      team: "ml",
      body: "train a model",
    });
    store.close();
  });

  it("throws UnknownAgentError for an unknown team", () => {
    const store = new SqliteStore(":memory:");
    const post = () =>
      postFromHuman(
        store,
        fsDefinitions(AGENTS),
        { to: "team:nope", body: "hi" },
        systemIds,
      );
    expect(post).toThrow(UnknownAgentError);
    expect(post).toThrow("unknown team 'nope'");
    expect(store.claimNext()).toBeNull();
    store.close();
  });
});
