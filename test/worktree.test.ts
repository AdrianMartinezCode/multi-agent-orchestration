import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureWorktree,
  instanceWorktrees,
} from "../src/adapters/claude/worktree.ts";
import { gitRepo } from "./git.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "worktree-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("ensureWorktree", () => {
  it("creates the worktree on branch agent/<id> once, then reuses it", () => {
    const repo = gitRepo(join(root, "repo"));
    const path = ensureWorktree("coder", repo, join(root, "worktrees"));
    expect(path).toBe(join(root, "worktrees", "coder"));
    expect(existsSync(join(path, "a.txt"))).toBe(true);
    const branch = execFileSync("git", ["branch", "--show-current"], {
      cwd: path,
      encoding: "utf8",
    }).trim();
    expect(branch).toBe("agent/coder");

    writeFileSync(join(path, "b.txt"), "work in progress");
    expect(ensureWorktree("coder", repo, join(root, "worktrees"))).toBe(path);
    expect(existsSync(join(path, "b.txt"))).toBe(true);
  });

  it("reuses an existing agent branch when the worktree folder is gone", () => {
    const repo = gitRepo(join(root, "repo"));
    const path = ensureWorktree("coder", repo, join(root, "worktrees"));
    rmSync(path, { recursive: true, force: true });
    execFileSync("git", ["worktree", "prune"], { cwd: repo });
    expect(ensureWorktree("coder", repo, join(root, "worktrees"))).toBe(path);
  });

  it("gives each thread of an instance its own worktree and branch, next to the agent's (ADR 0051)", () => {
    const repo = gitRepo(join(root, "repo"));
    const dir = join(root, "worktrees");
    const own = ensureWorktree("res", repo, dir); // agent/res exists first
    const t1 = ensureWorktree("res", repo, dir, "t1");
    const t2 = ensureWorktree("res", repo, dir, "t-2b");
    expect([own, t1, t2]).toEqual([
      join(dir, "res"),
      join(dir, "res@t1"),
      join(dir, "res@t-2b"),
    ]);
    const branch = (cwd: string) =>
      execFileSync("git", ["branch", "--show-current"], {
        cwd,
        encoding: "utf8",
      }).trim();
    expect([branch(t1), branch(t2)]).toEqual([
      "agent/res@t1",
      "agent/res@t-2b",
    ]);
    expect(ensureWorktree("res", repo, dir, "t1")).toBe(t1);
    expect(instanceWorktrees(dir).map((w) => [w.agent, w.thread])).toEqual([
      ["res", "t-2b"],
      ["res", "t1"],
    ]);
  });

  it("names a task thread's worktree task@<id> and reads it back (ADR 0065)", () => {
    const repo = gitRepo(join(root, "repo"));
    const dir = join(root, "worktrees");
    const path = ensureWorktree("res", repo, dir, "task:t_1a2b");
    expect(path).toMatch(/res@task@t_1a2b$/);
    expect(instanceWorktrees(dir).map((w) => [w.thread, w.branch])).toEqual([
      ["task:t_1a2b", "agent/res@task@t_1a2b"],
    ]);
  });

  it.each([
    "../x",
    "a/b",
    "",
    ".hidden",
    "x y",
    "a@b",
    "t1.lock",
    "task:../x",
    "task:",
  ])("refuses the unsafe thread id %j", (thread) => {
    const repo = gitRepo(join(root, "repo"));
    expect(() =>
      ensureWorktree("res", repo, join(root, "worktrees"), thread),
    ).toThrow(/cannot name a worktree/);
  });

  it("refuses a workspace that is not a git repository", () => {
    mkdirSync(join(root, "plain"));
    expect(() =>
      ensureWorktree("coder", join(root, "plain"), join(root, "worktrees")),
    ).toThrow(/is not a git repository/);
  });
});
