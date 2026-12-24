// Adapters that read a plugin's agents through the `Definitions` port, not the
// core `agents/` folder alone (ADR 0154): the metrics rows, an agent's details,
// the worktree instances and the CLI's `send`. Plugin agents are
// `<plugin>.<name>`; the fixture is `test/fixtures/plugins/audio`.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { MetricsResult } from "../src/ports/store/metrics.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const FIXTURE = join(
  import.meta.dirname,
  "fixtures",
  "plugins",
  "audio",
  ".agentbus",
);
const BASE = "http://127.0.0.1:7777";

let root: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plugin-agents-adapters-"));
  store = new SqliteStore(":memory:");
});

afterEach(() => {
  vi.useRealTimers();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

/** A copy of the audio plugin as `<root>/audio-repo/.agentbus`, and its root. */
function audioRepo(): { repo: string; plugin: PluginRoot } {
  const repo = join(root, "audio-repo");
  mkdirSync(repo, { recursive: true });
  cpSync(FIXTURE, join(repo, ".agentbus"), { recursive: true });
  return {
    repo,
    plugin: {
      definitionsDir: join(repo, ".agentbus"),
      repoDir: repo,
      serverRoot: root,
    },
  };
}

/** The server's `agents/` folder, empty: only the plugin has agents. */
function coreAgents(): string {
  const agentsDir = join(root, "agents");
  mkdirSync(agentsDir, { recursive: true });
  return agentsDir;
}

/** An app whose definitions know `plugin`, and a getter for its JSON. */
function appWith(plugin: PluginRoot) {
  const agentsDir = coreAgents();
  const app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: "test-token",
    port: 7777,
    definitions: fsDefinitions(agentsDir, [plugin]),
    ...prolog(agentsDir),
  });
  return async <T>(path: string): Promise<T> =>
    (await (
      await app.request(`${BASE}${path}`, {
        headers: { authorization: "Bearer test-token" },
      })
    ).json()) as T;
}

describe("GET /api/metrics?by=agent", () => {
  it("gives a plugin agent's row the model it is configured with", async () => {
    const { plugin } = audioRepo();
    const get = appWith(plugin);
    const msg = store.enqueue({
      thread: "t1",
      from: "human",
      to: "audio.mixer",
      kind: "tell",
      body: "Hi",
      hops: 0,
    });
    store.claimNext(msg.to);
    store.saveTurn({
      messageId: msg.id,
      agent: msg.to,
      outputText: "ok",
      toolCalls: [],
      metrics: {
        inputTokens: 1,
        cachedTokens: 0,
        outputTokens: 1,
        durationMs: 10,
      },
    });
    store.complete(msg.id);
    const { rows } = await get<MetricsResult>("/api/metrics?by=agent");
    expect(rows.find((r) => r.key === "audio.mixer")?.configured).toBe(
      "sonnet",
    );
  });
});

describe("GET /api/agents/:id workflows", () => {
  type Details = { workflows: string[] };

  it("lists the workflows its team attaches to a plugin agent", async () => {
    const { plugin } = audioRepo();
    const get = appWith(plugin);
    expect((await get<Details>("/api/agents/audio.mixer")).workflows).toEqual([
      "audio.change",
    ]);
  });

  it("lists the workflows attached to the agent itself", async () => {
    const { plugin, repo } = audioRepo();
    writeFileSync(
      join(repo, ".agentbus", "agents", "reviewer", "agent.md"),
      "---\nname: Reviewer\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\nworkflows: [change]\n---\nYou review.\n",
    );
    const get = appWith(plugin);
    expect(
      (await get<Details>("/api/agents/audio.reviewer")).workflows,
    ).toEqual(["audio.change"]);
  });

  it("finds a plugin agent's team when its agent.md does not load", async () => {
    const { plugin, repo } = audioRepo();
    writeFileSync(
      join(repo, ".agentbus", "agents", "reviewer", "agent.md"),
      "---\nrunner: nonsense\n---\nBroken.\n",
    );
    const get = appWith(plugin);
    const details = await get<Details & { definition: { error?: string } }>(
      "/api/agents/audio.reviewer",
    );
    expect(details.definition.error).toBeDefined();
    expect(details.workflows).toEqual(["audio.change"]);
  });
});
