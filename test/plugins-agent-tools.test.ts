// The plugin tools an agent with `manages_plugins: true` has (ADR 0160, E1
// part 1): offered only with the field, refusing without a registry, and
// `register_plugin` taking only the task's workspace, and `land_plugin` landing
// the task branch by fast-forward after checking every file of the diff.
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTool } from "../src/core/app/act.ts";
import { newEffectSink } from "../src/core/app/chain/run.ts";
import { taskOfThread } from "../src/core/app/plugins-env.ts";
import { agentToolSpecs } from "../src/core/app/tools.ts";
import { PLUGINS_TOOLS } from "../src/features/plugins/adapters/tools.ts";
import { taskGateFacts } from "../src/features/tasks/app/guards.ts";
import { wireFeatures } from "../src/main/features.ts";
import { ALLOW, World } from "./chain/world.ts";
import { gitRepo } from "./git.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";

const SIX = [
  "land_plugin",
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
function onb(workspace?: string, id = "t_onb00001") {
  const made = world.context(ALLOW, {
    agent: "onb",
    thread: `task:${id}`,
  });
  made.ctx.plugins = {
    file: join(world.root, "plugins.json"),
    serverRoot: world.root,
    store: world.store,
    clock: made.ctx.clock,
  };
  made.ctx.task = { id, ...(workspace && { workspace }) };
  if (!world.store.tasks.get(id)) {
    world.store.tasks.create({
      id,
      agent: "onb",
      requestedBy: "human",
      input: "Set up the plugin",
      ...(workspace && { workspace }),
    });
  }
  return made;
}

/** What the task recorded for the gate (ADR 0161): the landed checkouts and registered plugins. */
const marks = () => ({
  landed: world.store.tasks
    .eventsOfType("t_onb00001", "plugin.landed")
    .map((e) => e.data),
  registered: world.store.tasks
    .eventsOfType("t_onb00001", "plugin.registered")
    .map((e) => e.data),
});

describe("which agents are offered the plugin tools", () => {
  it("none without manages_plugins", () => {
    expect(names("lead")).toEqual([]);
  });

  it("the plugin tools with it, and never unregister_plugin", () => {
    const offered = names("onb");
    expect(offered).toEqual(SIX);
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

  it("register_plugin records the plugin on the task, and a refusal records nothing", async () => {
    const repo = pluginRepo(home.home);
    const { ctx } = onb(repo);
    await runTool(
      {
        id: "c1",
        name: "register_plugin",
        args: { repo: pluginRepo(home.home, "other-repo") },
      },
      ctx,
    );
    expect(marks().registered).toEqual([]);
    await runTool({ id: "c2", name: "register_plugin", args: { repo } }, ctx);
    expect(marks().registered).toEqual([{ plugin: "audio", repo }]);
    // The gate sees it on a create_task of this task's turn (ADR 0161).
    const create = { kind: "create_task", agent: "audio.dev", input: "x" };
    expect(taskGateFacts(create as never, ctx as never)).toMatchObject({
      registeredPlugins: ["audio"],
    });
    // Another onboarding starts with none: the mark belongs to one task.
    const second = onb(repo, "t_onb00002").ctx;
    const facts = taskGateFacts(create as never, second as never);
    expect(facts).not.toHaveProperty("registeredPlugins");
    expect(facts).not.toHaveProperty("landedCheckouts");
  });
});

const TASK_BRANCH = "agent/onb@task@t_onb00001";

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
  }).trim();

/** A workspace on `main` with `src/x`, and the caller's task branch at the same commit. */
function workspace() {
  const repo = gitRepo(join(home.home, "ws"));
  sh(repo, "branch", "-M", "main");
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "x"), "x\n");
  sh(repo, "add", ".");
  sh(repo, "commit", "-qm", "src");
  sh(repo, "branch", TASK_BRANCH);
  return repo;
}

/** Commits what `write` puts in a worktree of the task branch, as the agent would. */
function commitOnTask(repo: string, write: (dir: string) => void) {
  const dir = join(home.home, "wt");
  sh(repo, "worktree", "add", "-q", dir, TASK_BRANCH);
  write(dir);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-qm", "onboard");
  sh(repo, "worktree", "remove", "--force", dir);
  return sh(repo, "rev-parse", TASK_BRANCH);
}

const put = (dir: string, file: string, text = "x\n") => {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
};

const land = (repo: string, branch = "main") => {
  const { ctx } = onb(repo);
  return runTool({ id: "c1", name: "land_plugin", args: { branch } }, ctx);
};

/** The checkout's branch, HEAD and status, to see that a refusal changed nothing. */
const state = (repo: string) => [
  sh(repo, "branch", "--show-current"),
  sh(repo, "rev-parse", "HEAD"),
  sh(repo, "status", "--porcelain", "--untracked-files=all"),
];

describe("land_plugin", () => {
  it("fast-forwards the checkout to the task branch commit", async () => {
    const repo = workspace();
    const sha = commitOnTask(repo, (d) => {
      put(d, ".agentbus/plugin.md", "# plugin\n");
      put(d, ".agentbus/agents/a/agent.md", "---\nmodel: default\n---\nHi\n");
    });
    const out = await land(repo);
    expect(out.content).not.toMatch(/^error/);
    expect(out.content).toContain(sha);
    expect(sh(repo, "rev-parse", "HEAD")).toBe(sha);
    expect(sh(repo, "branch", "--show-current")).toBe("main");
    // ADR 0161: the landing is recorded on the task, and the gate reads it back.
    expect(marks().landed).toEqual([{ checkout: repo, sha }]);
    const { ctx } = onb(repo);
    const register = PLUGINS_TOOLS.find((t) => t.name === "register_plugin");
    const action = { kind: "plugins", op: "register_plugin", args: { repo } };
    expect(register?.facts?.(action as never, ctx as never)).toEqual({
      landedCheckouts: [repo],
    });
    // Another onboarding of the same checkout has landed nothing of its own.
    const second = onb(repo, "t_onb00002").ctx;
    expect(register?.facts?.(action as never, second as never)).toEqual({});
  });

  it("prepare names the checkout, the branch and the commit in the action", () => {
    const repo = workspace();
    const sha = commitOnTask(repo, (d) => put(d, ".agentbus/plugin.md"));
    const { ctx } = onb(repo);
    const tool = PLUGINS_TOOLS.find((t) => t.name === "land_plugin");
    if (!tool?.prepare) throw new Error("land_plugin has no prepare");
    const made = tool.toAction({
      id: "c",
      name: "land_plugin",
      args: { branch: "main" },
    });
    if (!("action" in made)) throw new Error(made.error);
    const full = {
      ...ctx,
      path: "native" as const,
      effects: newEffectSink(),
      agentId: "onb",
    };
    const prepared = tool.prepare(made.action, full);
    if (!("action" in prepared)) throw new Error(prepared.error);
    // The approval the human reads says that it also registers (ADR 0161).
    expect(JSON.stringify(prepared.action)).toMatch(/also registers/);
    expect(tool.term(prepared.action, {} as never)).toEqual([
      "land_plugin",
      repo,
      "main",
      sha,
    ]);
    // A grant covers that commit only: the branch moving refuses the execute.
    commitOnTask(repo, (d) => put(d, ".agentbus/more.md"));
    const before = state(repo);
    const out = tool.execute(
      prepared.action,
      full,
      { decision: "allow" } as never,
      {},
    );
    expect(out).toMatch(/^error: .*moved/);
    expect(state(repo)).toEqual(before);
  });

  const refusals: [string, RegExp, (repo: string) => void, boolean?][] = [
    [
      "an untracked file",
      /untracked.*stray\.txt|stray\.txt.*untracked|uncommitted.*stray\.txt/s,
      (repo) => writeFileSync(join(repo, "stray.txt"), "s\n"),
    ],
    [
      "a change to a tracked file",
      /uncommitted.*a\.txt/s,
      (repo) => writeFileSync(join(repo, "a.txt"), "changed\n"),
    ],
    [
      "the checkout on another branch",
      /'dev'.*'main'|not 'main'/,
      (repo) => sh(repo, "checkout", "-q", "-b", "dev"),
    ],
    [
      "a commit on the checkout after the branch point",
      /fast-forward/,
      (repo) => {
        writeFileSync(join(repo, "later.txt"), "l\n");
        sh(repo, "add", ".");
        sh(repo, "commit", "-qm", "later");
      },
    ],
  ];
  it.each(refusals)("refuses %s", async (_name, reason, setup) => {
    const repo = workspace();
    commitOnTask(repo, (d) => put(d, ".agentbus/plugin.md"));
    setup(repo);
    const before = state(repo);
    const out = await land(repo);
    expect(out.content).toMatch(/^error: /);
    expect(out.content).toMatch(reason);
    expect(state(repo)).toEqual(before);
    expect(marks().landed).toEqual([]);
  });

  const diffs: [string, RegExp, (dir: string, repo: string) => void][] = [
    [
      "a change to src/x.ts",
      /src\/x\.ts.*\.agentbus/s,
      (d) => put(d, "src/x.ts"),
    ],
    [
      "agent.ts",
      /agents\/a\/agent\.ts.*trust/s,
      (d) => put(d, ".agentbus/agents/a/agent.ts"),
    ],
    [
      "events.json",
      /events\.json.*trust/s,
      (d) => put(d, ".agentbus/agents/a/events.json", "{}"),
    ],
    [
      "a .pl file",
      /rules\/r\.pl.*trust/s,
      (d) => put(d, ".agentbus/rules/r.pl", "a.\n"),
    ],
    [
      "a symlink",
      /link.*symlink|symlink.*link/s,
      (d) => {
        mkdirSync(join(d, ".agentbus"), { recursive: true });
        symlinkSync("../a.txt", join(d, ".agentbus", "link"));
      },
    ],
    [
      "a gitlink",
      /sub.*gitlink|gitlink.*sub/s,
      // A repo inside the folder: `git add -A` records it as a gitlink.
      (d) => gitRepo(join(d, ".agentbus", "sub")),
    ],
    [
      "a rename from src/x to .agentbus/x",
      /src\/x.*\.agentbus/s,
      (d) => {
        sh(d, "rm", "-q", "src/x");
        put(d, ".agentbus/x");
      },
    ],
  ];
  it.each(diffs)("refuses a commit with %s", async (_name, reason, write) => {
    const repo = workspace();
    commitOnTask(repo, (d) => {
      put(d, ".agentbus/plugin.md");
      write(d, repo);
    });
    const before = state(repo);
    const out = await land(repo);
    expect(out.content).toMatch(/^error: /);
    expect(out.content).toMatch(reason);
    expect(state(repo)).toEqual(before);
  });

  it("refuses a branch with no changes", async () => {
    const repo = workspace();
    const before = state(repo);
    const out = await land(repo);
    expect(out.content).toMatch(/^error: .*no changes/);
    expect(state(repo)).toEqual(before);
  });

  it("refuses when the caller's task branch is missing", async () => {
    const repo = workspace();
    sh(repo, "branch", "-D", TASK_BRANCH);
    const before = state(repo);
    const out = await land(repo);
    expect(out.content).toMatch(/^error: .*task branch.*missing/);
    expect(state(repo)).toEqual(before);
  });

  it("refuses when the task has no workspace", async () => {
    const { ctx } = onb();
    const out = await runTool(
      { id: "c1", name: "land_plugin", args: { branch: "main" } },
      ctx,
    );
    expect(out.content).toMatch(/^error: .*workspace/);
  });
});
