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
import { ensureWorktree } from "../src/claude/worktree.ts";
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

  it("refuses a workspace that is not a git repository", () => {
    mkdirSync(join(root, "plain"));
    expect(() =>
      ensureWorktree("coder", join(root, "plain"), join(root, "worktrees")),
    ).toThrow(/is not a git repository/);
  });
});
