// A task names the repo its Claude agent works in (ADR 0073).
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listInstances } from "../src/adapters/claude/instances.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { taskWorkspace } from "../src/adapters/git/workspace.ts";
import { turnWorkdir } from "../src/adapters/headless/workdir.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { createTask, listAgents } from "../src/core/app/task-service.ts";
import { toAction } from "../src/core/app/tools.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

let root: string;
let store: SqliteStore;
let agentsDir: string;
let worktreesDir: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

function writeAgent(id: string, frontmatter: string) {
  const dir = join(agentsDir, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    `---\n${frontmatter}\n---\nYou are ${id}.\n`,
  );
}

const coder = () => new Agent({ dir: join(agentsDir, "coder") }).load();

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "task-ws-")));
  agentsDir = join(root, "agents");
  worktreesDir = join(root, "data", "worktrees");
  gitRepo(join(root, "repos", "default"));
  gitRepo(join(root, "repos", "allowed", "one"));
  gitRepo(join(root, "repos", "other"));
  mkdirSync(join(root, "repos", "allowed", "one", "src"));
  mkdirSync(join(root, "plain"));
  writeAgent(
    "coder",
    [
      "route: claude-code",
      "model: sonnet",
      "workspace: repos/default",
      "workspaces: [repos/allowed]",
      'accepts_tasks_from: ["*"]',
    ].join("\n"),
  );
  writeAgent(
    "repo-only",
    [
      "route: claude-code",
      "model: sonnet",
      "workspaces: [repos/allowed]",
      'accepts_tasks_from: ["*"]',
    ].join("\n"),
  );
  writeAgent("writer", 'model: w\naccepts_tasks_from: ["*"]');
  store = new SqliteStore(join(root, "agents.db"));
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const deps = () => ({
  clock: systemClock,
  ids: systemIds,
  store,
  definitions: fsDefinitions(agentsDir),
  workspace: hostPorts.workspace,
  ...prolog(agentsDir),
});
const term = "external:term" as const;

describe("taskWorkspace", () => {
  it("names the repo's top, followed through symlinks", () => {
    const link = join(root, "link");
    symlinkSync(join(root, "repos", "allowed", "one"), link);
    expect(taskWorkspace(root, coder(), "link/src")).toEqual({
      workspace: join(root, "repos", "allowed", "one"),
    });
    expect(taskWorkspace(root, coder(), undefined)).toEqual({});
  });

  it("refuses a missing folder, a folder outside git, and agents without folders", () => {
    expect(taskWorkspace(root, coder(), "nope")).toEqual({
      error: `workspace ${join(root, "nope")} does not exist`,
    });
    expect(taskWorkspace(root, coder(), "plain")).toEqual({
      error: `workspace ${join(root, "plain")} is not in a git repository`,
    });
    const writer = new Agent({ dir: join(agentsDir, "writer") }).load();
    expect(taskWorkspace(root, writer, "repos/other")).toEqual({
      error: "agent 'writer' does not work in a folder",
    });
    const repoOnly = new Agent({ dir: join(agentsDir, "repo-only") }).load();
    expect(taskWorkspace(root, repoOnly, undefined)).toMatchObject({
      error: expect.stringContaining("has no default workspace"),
    });
  });
});

describe("create_task with a workspace", () => {
  it("stores the repo top of an allowed folder", async () => {
    const task = await createTask(deps(), term, {
      agent: "coder",
      input: "Fix it.",
      workspace: join(root, "repos", "allowed", "one", "src"),
    });
    expect(task.workspace).toBe(join(root, "repos", "allowed", "one"));
    expect(store.tasks.get(task.id)?.workspace).toBe(task.workspace);
    // The agent reads the folder, to name it in tasks it creates (ADR 0076).
    const [first] = store.threadMessages(`task:${task.id}`);
    expect(first?.body).toBe(
      `Task ${task.id} from external:term:\n\nWorkspace: ${task.workspace}\n\nFix it.`,
    );
  });

  it("denies a repo outside the agent's workspaces (workspace_allowed/2)", async () => {
    await expect(
      createTask(deps(), term, {
        agent: "coder",
        input: "Fix it.",
        workspace: "repos/other",
      }),
    ).rejects.toThrow("denied by workspace_allowed");
    expect(store.tasks.list()).toEqual([]);
  });

  it("refuses a task without a folder for an agent with no default", async () => {
    await expect(
      createTask(deps(), term, { agent: "repo-only", input: "Fix it." }),
    ).rejects.toThrow(/has no default workspace/);
  });

  it("is an optional argument of the agent tool", () => {
    expect(
      toAction({
        id: "c1",
        name: "create_task",
        args: { agent: "coder", input: "x", workspace: " repos/allowed/one " },
      }),
    ).toEqual({
      action: {
        kind: "create_task",
        agent: "coder",
        input: "x",
        workspace: "repos/allowed/one",
      },
    });
    expect(
      toAction({
        id: "c1",
        name: "create_task",
        args: { agent: "coder", input: "x", workspace: "" },
      }),
    ).toHaveProperty("error");
  });

  it("lists each agent's folders for orchestrators", () => {
    const coderEntry = listAgents(deps(), term).find((a) => a.id === "coder");
    expect(coderEntry).toMatchObject({
      workspace: join(root, "repos", "default"),
      workspaces: [join(root, "repos", "allowed")],
    });
  });
});

describe("where the task's turn runs", () => {
  it("in its own worktree of the named repo; other threads in the default's", async () => {
    const repo = join(root, "repos", "allowed", "one");
    const task = await createTask(deps(), term, {
      agent: "coder",
      input: "Fix it.",
      workspace: repo,
    });
    const dir = turnWorkdir(store, coder(), task.thread, worktreesDir);
    expect(dir).toBe(join(worktreesDir, `coder@task@${task.id}`));
    expect(git(repo, "worktree", "list")).toContain(dir);
    expect(git(dir, "branch", "--show-current")).toBe(
      `agent/coder@task@${task.id}`,
    );

    // A static agent's other threads keep its one shared worktree (ADR 0024).
    const shared = turnWorkdir(store, coder(), "t1", worktreesDir);
    expect(shared).toBe(join(worktreesDir, "coder"));
    expect(git(join(root, "repos", "default"), "worktree", "list")).toContain(
      shared,
    );

    // Cleanup looks at the task's repo.
    const instances = listInstances({
      store,
      definitions: fsDefinitions(agentsDir),
      worktreesDir,
    });
    expect(instances).toMatchObject([
      { thread: task.thread, workspace: repo, ahead: 0, dirty: false },
    ]);
  });

  it("fails clearly for an agent with no default outside a task", () => {
    const spec = new Agent({ dir: join(agentsDir, "repo-only") }).load();
    expect(() => turnWorkdir(store, spec, "t1", worktreesDir)).toThrow(
      /has no default workspace/,
    );
  });
});
