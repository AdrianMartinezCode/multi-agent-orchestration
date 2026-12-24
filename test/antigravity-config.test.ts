// runner: antigravity-cli: its frontmatter, the folder it works in, and the
// stub the stack registers until the real runner exists.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FsAgent as Agent,
  loadAllAgents,
} from "../src/adapters/definitions/agents.ts";
import { FakeModel } from "../src/adapters/fake/fake-model.ts";
import { taskWorkspace } from "../src/adapters/git/workspace.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import { startStack } from "../src/main/stack.ts";
import type { TurnOutcome } from "../src/ports/runner.ts";
import { gitRepo } from "./git.ts";
import { RULES_DIR } from "./prolog.ts";

const AGY = "runner: antigravity-cli\nmodel: gemini-3-pro\n";

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "antigravity-")));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeAgent(frontmatter: string, agentsDir = join(root, "agents")) {
  const dir = join(agentsDir, "agy");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "agent.md"), `---\n${frontmatter}\n---\nCode.\n`);
  return dir;
}

const load = (frontmatter: string) =>
  new Agent({ dir: writeAgent(frontmatter) }).load();

function expectConfigError(
  frontmatter: string,
  field: string,
  message?: string,
) {
  let error: unknown;
  try {
    load(frontmatter);
  } catch (err) {
    error = err;
  }
  expect(error).toBeInstanceOf(AgentConfigError);
  expect((error as AgentConfigError).field).toBe(field);
  if (message) expect((error as Error).message).toContain(message);
}

describe("runner: antigravity-cli", () => {
  it("loads on route antigravity, keeping its fields", () => {
    const spec = load(
      `${AGY}workspace: repo\nworkspaces: [repos]\nbash: [ls]\nweb: true\neffort: max`,
    );
    expect(spec).toMatchObject({
      runner: "antigravity-cli",
      route: "antigravity",
      model: "gemini-3-pro",
      workspace: join(root, "repo"),
      workspaces: [join(root, "repos")],
      bash: ["ls"],
      web: true,
      effort: "max",
    });
  });

  it("is reached by runner:, never by route:", () => {
    expect(load(`${AGY}workspaces: [repos]`).route).toBe("antigravity");
    expectConfigError("route: antigravity\nmodel: m\nworkspace: repo", "route");
  });

  it("rejects route: claude-code on route", () => {
    expectConfigError(`${AGY}route: claude-code\nworkspace: repo`, "route");
  });

  it.each([
    ["a missing model", ""],
    ["a chain", 'model: "a > b"\n'],
    ["a two item list", "model: [a, b]\n"],
  ])("requires one model: rejects %s", (_, model) => {
    expectConfigError(
      `runner: antigravity-cli\n${model}workspace: repo`,
      "model",
    );
  });

  it("requires workspace or workspaces", () => {
    expectConfigError(AGY, "workspace");
  });

  it.each([
    ["max_budget_usd", "1", "agy reports no cost"],
    ["subagents", "true", undefined],
    ["subagents", "[reviewer]", undefined],
    ["skills", "[review]", undefined],
    ["capabilities", "[github]", undefined],
    ["fallback_model", "other", undefined],
    ["tags", "[fast]", undefined],
    ["effort", "none", undefined],
  ])("rejects %s: %s, naming the field", (field, value, message) => {
    expectConfigError(
      `${AGY}workspace: repo\n${field}: ${value}`,
      field,
      message,
    );
  });

  it("takes a task's git repo as its working folder", () => {
    const repo = join(root, "repos", "one");
    gitRepo(repo);
    const agent = load(`${AGY}workspaces: [repos]`);
    expect(taskWorkspace(root, agent, "repos/one")).toEqual({
      workspace: repo,
    });
    expect(taskWorkspace(root, agent, undefined)).toMatchObject({
      error: expect.stringContaining("no default workspace"),
    });
  });

  it("defaults a plugin agent's workspace to the plugin repo", () => {
    const repo = join(root, "plugin-repo");
    const definitionsDir = join(repo, ".agentbus");
    writeAgent(`description: Codes.\n${AGY}`, join(definitionsDir, "agents"));
    writeFileSync(
      join(definitionsDir, "plugin.md"),
      "---\nid: audio\nname: audio\nversion: 0.1.0\nworkspaces: [.]\n---\nAgents.\n",
    );
    mkdirSync(join(root, "agents"));
    const plugin = {
      definitionsDir,
      repoDir: repo,
      serverRoot: join(import.meta.dirname, ".."),
    };
    const agent = loadAllAgents(
      join(root, "agents"),
      [plugin],
      join(root, "memory"),
    ).find((a) => a.id === "audio.agy");
    expect(agent?.load().workspace).toBe(repo);
  });

  it("runs a turn through the antigravity runner of the stack", async () => {
    gitRepo(join(root, "data", "sandbox"));
    writeAgent(`${AGY}workspace: data/sandbox\ncan_message: []`);
    const store = new SqliteStore(join(root, "data", "agents.db"));
    const outcomes: TurnOutcome[] = [];
    let stack: Awaited<ReturnType<typeof startStack>> | undefined;
    try {
      stack = await startStack({
        store,
        agentsDir: join(root, "agents"),
        rulesDir: RULES_DIR,
        port: 0,
        models: () => new FakeModel([]),
        onTurn: (o) => outcomes.push(o),
        // Never the real agy, nor the human's settings.
        antigravity: {
          bin: join(import.meta.dirname, "fixtures", "fake-agy.mjs"),
          home: join(root, "home"),
        },
      });
      const trigger = store.enqueue({
        thread: "t1",
        from: "human",
        to: "agy",
        kind: "tell",
        body: "start",
        hops: 0,
      });
      await stack.dispatcher.runUntilIdle();

      expect(outcomes).toEqual([
        expect.objectContaining({ status: "done" }),
      ]);
      expect(store.get(trigger.id)?.status).toBe("done");
    } finally {
      await stack?.close();
      store.close();
    }
  });
});
