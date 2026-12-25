// Where the turn of an agent with `worktree: false` runs: in the task's repo
// itself, else in an empty repo of its own.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { turnWorkdir } from "../../../src/adapters/headless/workdir.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import { gitRepo } from "../../git.ts";

const spec = {
  id: "eval-labeller",
  kind: "instantiated",
  worktree: false,
} as unknown as AgentSpec;

let root: string;
let worktreesDir: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "no-worktree-")));
  worktreesDir = join(root, "worktrees");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A store whose every task is the labeller's, naming `workspace`. */
const storeWith = (workspace?: string) =>
  ({
    tasks: { get: () => ({ agent: spec.id, workspace }) },
  }) as unknown as Parameters<typeof turnWorkdir>[0];

describe("turnWorkdir with worktree: false", () => {
  it("runs in the task's repo itself, creating no worktree or branch", () => {
    const repo = gitRepo(join(root, "repo"));
    const worktrees = git(repo, "worktree", "list");
    const branches = git(repo, "branch", "--list");

    for (const thread of ["task:t_1", "task:t_1", "task:t_2"]) {
      expect(turnWorkdir(storeWith(repo), spec, thread, worktreesDir)).toBe(
        repo,
      );
    }

    expect(git(repo, "worktree", "list")).toBe(worktrees);
    expect(git(repo, "branch", "--list")).toBe(branches);
  });

  it.each([
    ["a workspace that does not exist", "missing"],
    ["a workspace that is not a git repo", "plain"],
    ["no workspace", undefined],
  ])("given %s, runs in the empty .no-repo repo", (_name, folder) => {
    mkdirSync(join(root, "plain"));
    const store = storeWith(folder && join(root, folder));
    const noRepo = join(worktreesDir, ".no-repo");

    expect(turnWorkdir(store, spec, "task:t_1", worktreesDir)).toBe(noRepo);
    expect(turnWorkdir(store, spec, "task:t_1", worktreesDir)).toBe(noRepo);
    expect(git(noRepo, "rev-parse", "--show-toplevel")).toBe(noRepo);
    expect(git(noRepo, "ls-files")).toBe("");
  });
});

describe("turnWorkdir for a toolless agent", () => {
  it.each([
    ["only its default workspace", false],
    ["a task that names a workspace", true],
  ])("given %s, runs in .no-repo, leaving the repo alone", (_name, named) => {
    const repo = gitRepo(join(root, "repo"));
    const judge = {
      id: spec.id,
      kind: "instantiated",
      judgesEvals: true,
      workspace: repo,
    } as unknown as AgentSpec;
    const store = storeWith(named ? repo : undefined);
    const worktrees = git(repo, "worktree", "list");
    const branches = git(repo, "branch", "--list");

    for (const thread of ["task:t_1", "task:t_2"]) {
      expect(turnWorkdir(store, judge, thread, worktreesDir)).toBe(
        join(worktreesDir, ".no-repo"),
      );
    }

    expect(git(repo, "worktree", "list")).toBe(worktrees);
    expect(git(repo, "branch", "--list")).toBe(branches);
  });
});
