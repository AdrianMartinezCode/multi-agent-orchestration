// The plugin tools an agent with `manages_plugins: true` has (ADR 0160, E1
// part 1): offered only with the field, refusing without a registry, and
// `register_plugin` taking only the task's workspace. `land_plugin` is the next task.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTool } from "../src/core/app/act.ts";
import { taskOfThread } from "../src/core/app/plugins-env.ts";
import { agentToolSpecs } from "../src/core/app/tools.ts";
import { wireFeatures } from "../src/main/features.ts";
import { ALLOW, World } from "./chain/world.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";

const FIVE = [
  "list_plugins",
  "plugin_format",
  "register_plugin",
  "scaffold_plugin",
  "validate_plugin",
];

let world: World;
let home: { home: string; drop: () => void };
let savedHome: string | undefined;

beforeEach(() => {
  wireFeatures();
  world = new World();
  home = tempHome();
  savedHome = process.env.HOME;
  process.env.HOME = home.home;
  mkdirSync(join(world.agentsDir, "onb"), { recursive: true });
  writeFileSync(
    join(world.agentsDir, "onb", "agent.md"),
    "---\nmodel: default\nmanages_plugins: true\n---\nYou are onb.\n",
  );
});

afterEach(() => {
  process.env.HOME = savedHome;
  home.drop();
  world.cleanup();
});

const names = (agent: string) =>
  agentToolSpecs(world.context(ALLOW, { agent }).ctx.spec)
    .map((t) => t.name)
    .filter((n) => /plugin/.test(n))
    .sort();

/** A context for `onb` with a registry in the world's folder and a task whose workspace is `workspace`. */
function onb(workspace?: string) {
  const made = world.context(ALLOW, {
    agent: "onb",
    thread: "task:t_onb00001",
  });
  made.ctx.plugins = {
    file: join(world.root, "plugins.json"),
    serverRoot: world.root,
    store: world.store,
    clock: made.ctx.clock,
  };
  made.ctx.task = { id: "t_onb00001", ...(workspace && { workspace }) };
  return made;
}

describe("which agents are offered the plugin tools", () => {
  it("none without manages_plugins", () => {
    expect(names("lead")).toEqual([]);
  });

  it("the plugin tools with it, and never unregister_plugin", () => {
    const offered = names("onb");
    expect(offered).toEqual(FIVE);
    expect(offered).not.toContain("unregister_plugin");
    expect(offered.filter((n) => /trust/.test(n))).toEqual([]);
  });
});

describe("the task a call works on", () => {
  it("is read from the task of the thread, with its stored workspace", () => {
    const task = world.store.tasks.create({
      agent: "onb",
      requestedBy: "human",
      input: "Set up the plugin",
      workspace: "/some/repo",
    });
    expect(taskOfThread(world.store, task.thread)).toEqual({
      id: task.id,
      workspace: "/some/repo",
    });
    expect(taskOfThread(world.store, "t1")).toBeUndefined();
    expect(taskOfThread(world.store, "task:t_nothere")).toBeUndefined();
  });
});

describe("running the tools", () => {
  it("list_plugins without a registry says there is none", async () => {
    const { ctx } = world.context(ALLOW, { agent: "onb" });
    const out = await runTool(
      { id: "c1", name: "list_plugins", args: {} },
      ctx,
    );
    expect(out.content).toMatch(/error: .*no plugin registry/);
  });

  it("list_plugins with a registry lists none at first", async () => {
    const { ctx } = onb();
    const out = await runTool(
      { id: "c1", name: "list_plugins", args: {} },
      ctx,
    );
    expect(JSON.parse(out.content)).toEqual({ plugins: [] });
  });

  it("plugin_format returns the format text", async () => {
    const { ctx } = onb();
    const out = await runTool(
      { id: "c1", name: "plugin_format", args: {} },
      ctx,
    );
    expect(out.content).toContain("manages_plugins");
  });

  it("register_plugin refuses a repo that is not the task's workspace", async () => {
    const repo = pluginRepo(home.home);
    const other = pluginRepo(home.home, "other-repo");
    const { ctx } = onb(repo);
    const out = await runTool(
      { id: "c1", name: "register_plugin", args: { repo: other } },
      ctx,
    );
    expect(out.content).toMatch(/^error: .*workspace/);
    const listed = await runTool(
      { id: "c2", name: "list_plugins", args: {} },
      ctx,
    );
    expect(JSON.parse(listed.content)).toEqual({ plugins: [] });
  });

  it("register_plugin refuses when the task has no workspace", async () => {
    const repo = pluginRepo(home.home);
    const { ctx } = onb();
    const out = await runTool(
      { id: "c1", name: "register_plugin", args: { repo } },
      ctx,
    );
    expect(out.content).toMatch(/^error: .*workspace/);
  });

  it("register_plugin registers the task's workspace", async () => {
    const repo = pluginRepo(home.home);
    const { ctx } = onb(repo);
    const out = await runTool(
      { id: "c1", name: "register_plugin", args: { repo } },
      ctx,
    );
    expect(out.content).not.toMatch(/^error/);
    const listed = await runTool(
      { id: "c2", name: "list_plugins", args: {} },
      ctx,
    );
    const { plugins } = JSON.parse(listed.content) as {
      plugins: { path: string }[];
    };
    expect(plugins.map((p) => p.path)).toEqual([repo]);
  });
});
