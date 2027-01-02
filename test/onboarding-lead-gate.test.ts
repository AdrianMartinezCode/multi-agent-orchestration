// The onboarding lead's own rules (ADR 0160, 0165), on the real agents/ folder:
// it writes only under .agentbus/, hands tasks to its two members and the core
// scout, researcher and builder, asks before a task for a plugin agent, and
// lands or registers only through the gate.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import type { Action } from "../src/core/gate/domain/model/action.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import type { PluginsSpec } from "../src/features/plugins/domain/model/manages-plugins.ts";
import type { FeatureAction } from "../src/features/types.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";

const ID = "onboarding-lead";
const WORK = "/home/u/work/target";

// A tiny plugin gives the gate a real plugin agent, `demo.dev`, that accepts
// tasks from anyone, so the onboarder's own rule is what answers.
const REPO = mkdtempSync(join(tmpdir(), "onboarder-plugin-"));
const DEFS = join(REPO, ".agentbus");
mkdirSync(join(DEFS, "agents", "dev"), { recursive: true });
writeFileSync(
  join(DEFS, "plugin.md"),
  "---\nid: demo\nname: Demo\nversion: 0.1.0\nworkspaces: [.]\n---\nDemo agents.\n",
);
writeFileSync(
  join(DEFS, "agents", "dev", "agent.md"),
  '---\nname: Dev\ndescription: Changes the demo code. Use to change it.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\naccepts_tasks_from: ["*"]\ncan_message: []\nbash: [ls]\n---\nYou are the dev.\n',
);
const DEMO: PluginRoot = {
  definitionsDir: DEFS,
  repoDir: REPO,
  serverRoot: join(import.meta.dirname, ".."),
};

const { gate } = prolog(AGENTS, { plugins: [DEMO] });
const spec = new Agent({ dir: join(AGENTS, ID) }).load() as PluginsSpec;
// The onboarder's task works in the repo it onboards, so its workspace is inside
// the plugin's repo and it reaches the plugin's agents (ADR 0164).
const decide = (action: Action | FeatureAction, task?: GateInput["task"]) =>
  gate.decide({
    agent: ID,
    action,
    spec,
    workdir: WORK,
    task: { workspace: REPO, ...task },
  } as GateInput);

const tool = (name: string, input: Record<string, unknown>): Action => ({
  kind: "tool",
  tool: name,
  input,
});
const edit = (path: string) => tool("Write", { file_path: path, content: "x" });
const bash = (command: string) => tool("Bash", { command });
const task = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});
const plugins = (op: string, args: Record<string, unknown>) =>
  ({ kind: "plugins", op, args }) as unknown as FeatureAction;

describe("the onboarding lead's agent file (ADR 0160, 0165)", () => {
  it("is a core agent that manages plugins under a hard ceiling", () => {
    expect(spec.id).toBe(ID);
    expect(spec.managesPlugins).toBe(true);
    expect(spec.maxBudgetUsd).toBe(25);
    expect(spec.maxConcurrentTasks).toBe(1);
    expect(spec.canMessage).toEqual([]);
    expect(spec.acceptsTasksFrom).toEqual(["human", "external:*"]);
  });

  it("runs only read commands, git add .agentbus and git commit", () => {
    expect(spec.bash).toEqual([
      "ls",
      "git status",
      "git log",
      "git diff",
      "git show",
      "git add .agentbus",
      "git commit",
    ]);
  });
});

describe("what it may write (ADR 0160)", () => {
  it("edits files under .agentbus/ in its worktree", async () => {
    for (const path of [
      ".agentbus/agents/a/agent.md",
      ".agentbus/x",
      `${WORK}/.agentbus/plugin.md`,
    ]) {
      await expect(decide(edit(path)), path).resolves.toEqual({
        decision: "allow",
        rule: "edit_in_workspace/2",
      });
    }
  });

  it("edits nothing else", async () => {
    for (const path of ["src/x", "runs/t1/notes.md", "README.md", "x"]) {
      await expect(decide(edit(path)), path).resolves.toEqual({
        decision: "deny",
        rule: `${ID}:onboard_only`,
      });
    }
  });

  it("never merges, pushes or checks out", async () => {
    for (const command of [
      "git merge main",
      "git merge --ff-only abc123",
      "git push origin main",
      "git checkout main",
    ]) {
      await expect(decide(bash(command)), command).resolves.toEqual({
        decision: "deny",
        rule: "bash_allowed/2",
      });
    }
  });

  it("stages .agentbus and commits", async () => {
    for (const command of ["git add .agentbus", 'git commit -m "Add plugin"']) {
      await expect(decide(bash(command)), command).resolves.toEqual({
        decision: "allow",
        rule: "bash_allowed/2",
      });
    }
  });
});

describe("whom it hands tasks to (ADR 0160)", () => {
  it("lets its members and the core scout, researcher and builder take tasks", async () => {
    for (const to of [
      "advocate",
      "onboard-researcher",
      "scout",
      "researcher",
      "builder",
    ]) {
      await expect(decide(task(to)), to).resolves.toMatchObject({
        decision: "allow",
      });
    }
  });

  it("asks before a task for a plugin agent", async () => {
    await expect(decide(task("demo.dev"))).resolves.toEqual({
      decision: "ask",
      rule: `${ID}:onboarding_delegates`,
    });
  });

  it("denies a task for any other core agent", async () => {
    for (const to of ["lead", "reviewer", "architect"]) {
      await expect(decide(task(to)), to).resolves.toEqual({
        decision: "deny",
        rule: `${ID}:onboarding_delegates`,
      });
    }
  });

  // ADR 0161: the human's "evaluate now" covers the evaluation tasks, so a task
  // for an agent of the plugin this task registered needs no approval.
  it("lets a task go to an agent of the plugin this task registered", async () => {
    await expect(
      decide(task("demo.dev"), { registeredPlugins: ["demo"] }),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("still asks for an agent of another plugin", async () => {
    await expect(
      decide(task("demo.dev"), { registeredPlugins: ["other"] }),
    ).resolves.toEqual({
      decision: "ask",
      rule: `${ID}:onboarding_delegates`,
    });
  });

  it("still denies a core agent when a plugin was registered", async () => {
    await expect(
      decide(task("reviewer"), { registeredPlugins: ["demo"] }),
    ).resolves.toEqual({
      decision: "deny",
      rule: `${ID}:onboarding_delegates`,
    });
  });
});

describe("the plugin tools (ADR 0160)", () => {
  it("reads and validates plugins without asking", async () => {
    for (const op of ["plugin_format", "validate_plugin", "list_plugins"]) {
      await expect(
        decide(plugins(op, { repo: WORK })),
        op,
      ).resolves.toMatchObject({ decision: "allow" });
    }
  });

  it("asks before landing a commit", async () => {
    await expect(
      decide(
        plugins("land_plugin", { branch: "main", checkout: WORK, sha: "abc" }),
      ),
    ).resolves.toEqual({ decision: "ask", rule: "land_plugin/3" });
  });

  it("asks before registering a plugin", async () => {
    await expect(
      decide(plugins("register_plugin", { repo: WORK })),
    ).resolves.toEqual({ decision: "ask", rule: "register_plugin/1" });
  });

  // ADR 0161: registering follows a land the human approved for this checkout.
  it("registers without asking the checkout this task landed", async () => {
    await expect(
      decide(plugins("register_plugin", { repo: WORK }), {
        landedCheckouts: [WORK],
      }),
    ).resolves.toEqual({ decision: "allow", rule: "register_plugin/1" });
  });

  it("asks to register a checkout this task did not land", async () => {
    await expect(
      decide(plugins("register_plugin", { repo: WORK }), {
        landedCheckouts: ["/home/u/work/elsewhere"],
      }),
    ).resolves.toEqual({ decision: "ask", rule: "register_plugin/1" });
    await expect(
      decide(plugins("register_plugin", { repo: WORK }), {
        landedCheckouts: [],
        registeredPlugins: ["demo"],
      }),
    ).resolves.toEqual({ decision: "ask", rule: "register_plugin/1" });
  });

  it("still asks to land after a land", async () => {
    await expect(
      decide(
        plugins("land_plugin", { branch: "main", checkout: WORK, sha: "abc" }),
        { landedCheckouts: [WORK] },
      ),
    ).resolves.toEqual({ decision: "ask", rule: "land_plugin/3" });
  });
});
