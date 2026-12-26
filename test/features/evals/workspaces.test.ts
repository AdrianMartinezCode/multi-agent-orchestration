// Trial workspaces and the git reads of a run (ADR 0162 §4), against real git in a temp folder.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitEvalGit } from "../../../src/features/evals/adapters/eval-git.ts";
import { GitWorkspaces } from "../../../src/features/evals/adapters/workspaces.ts";

let tmp: string;
let fixtures: string;
let root: string;
let workspaces: GitWorkspaces;
const git = new GitEvalGit();

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function put(dir: string, file: string, text: string) {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function commitAll(dir: string, message: string) {
  sh(dir, "add", "-A");
  sh(
    dir,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@localhost",
    "commit",
    "-m",
    message,
  );
  return sh(dir, "rev-parse", "HEAD");
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "evals-ws-"));
  fixtures = join(tmp, "fixtures");
  root = join(tmp, "data", "evals", "workspaces");
  put(fixtures, "small-ts/package.json", '{"name":"small-ts"}');
  put(fixtures, "small-ts/src/words.ts", "export const a = 1;\n");
  put(fixtures, "small-ts/node_modules/x/index.js", "// not copied");
  workspaces = new GitWorkspaces(root, fixtures);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("changed files", () => {
  it("lists non-ASCII names unquoted, tracked and untracked", async () => {
    const repo = join(tmp, "repo");
    put(repo, "src/café.ts", "export const a = 1;\n");
    sh(repo, "init", "-q");
    const base = commitAll(repo, "base");
    put(repo, "src/café.ts", "export const a = 2;\n");
    put(repo, "src/naïve.ts", "export {};\n");

    const changed = await git.changedFiles(repo, base);
    expect([...(changed ?? [])].sort()).toEqual([
      "src/café.ts",
      "src/naïve.ts",
    ]);
  });
});

describe("a fixture workspace", () => {
  it("is a fresh git repo with one commit holding the fixture's files", async () => {
    const ws = await workspaces.create({
      runId: "e_1",
      caseId: "add-slugify",
      trial: 2,
      workspace: { kind: "fixture", name: "small-ts" },
    });
    expect(ws.path).toBe(join(root, "e_1", "add-slugify-2"));
    expect(readFileSync(join(ws.path, "src/words.ts"), "utf8")).toContain(
      "export const a",
    );
    expect(existsSync(join(ws.path, "node_modules"))).toBe(false);
    expect(sh(ws.path, "rev-parse", "--show-toplevel")).toBe(ws.path);
    expect(sh(ws.path, "rev-list", "--count", "HEAD")).toBe("1");
    expect(sh(ws.path, "status", "--porcelain")).toBe("");
    expect(ws.baseSha).toBe(sh(ws.path, "rev-parse", "HEAD"));
  });

  it("is a new repo for each trial, so one trial's edits never reach another", async () => {
    const make = (trial: number) =>
      workspaces.create({
        runId: "e_1",
        caseId: "c",
        trial,
        workspace: { kind: "fixture", name: "small-ts" },
      });
    const [a, b] = [await make(1), await make(2)];
    writeFileSync(join(a.path, "src/words.ts"), "changed");
    expect(readFileSync(join(b.path, "src/words.ts"), "utf8")).toContain(
      "export const a",
    );
    expect(
      readFileSync(join(fixtures, "small-ts/src/words.ts"), "utf8"),
    ).toContain("export const a");
  });

  it("names the fixture when it does not exist", async () => {
    await expect(
      workspaces.create({
        runId: "e_1",
        caseId: "c",
        trial: 1,
        workspace: { kind: "fixture", name: "nope" },
      }),
    ).rejects.toThrow("fixture nope not found");
  });

  it("is removed by cleanup, with the worktree the task's agent made in it", async () => {
    const ws = await workspaces.create({
      runId: "e_1",
      caseId: "c",
      trial: 1,
      workspace: { kind: "fixture", name: "small-ts" },
    });
    const wt = join(tmp, "worktrees", "builder@task@t_1");
    sh(ws.path, "worktree", "add", wt, "-b", "agent/builder@task@t_1");
    await workspaces.cleanup(ws, wt);
    expect(existsSync(ws.path)).toBe(false);
    expect(existsSync(wt)).toBe(false);
  });

  it("cleanup never throws, even for a folder that is already gone", async () => {
    await expect(
      workspaces.cleanup({ path: join(root, "gone"), baseSha: "x" }, null),
    ).resolves.toBeUndefined();
  });
});

describe("a repo workspace", () => {
  let repo: string;
  let first: string;

  beforeEach(() => {
    repo = join(tmp, "source");
    mkdirSync(repo);
    sh(repo, "init", "-b", "main");
    put(repo, "a.txt", "one");
    first = commitAll(repo, "first");
    put(repo, "a.txt", "two");
    commitAll(repo, "second");
  });

  it("is a worktree of the repo at the ref", async () => {
    const ws = await workspaces.create({
      runId: "e_1",
      caseId: "c",
      trial: 1,
      workspace: { kind: "repo", path: repo, ref: first.slice(0, 7) },
    });
    expect(readFileSync(join(ws.path, "a.txt"), "utf8")).toBe("one");
    expect(ws.baseSha).toBe(first);
    expect(ws.source).toBe(repo);
    expect(sh(ws.path, "rev-parse", "--show-toplevel")).toBe(ws.path);
    expect(sh(repo, "branch", "--show-current")).toBe("main");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("two");
  });

  it("is removed from the repo by cleanup, with the task's worktree and branch", async () => {
    const ws = await workspaces.create({
      runId: "e_1",
      caseId: "c",
      trial: 1,
      workspace: { kind: "repo", path: repo, ref: first },
    });
    const wt = join(tmp, "worktrees", "builder@task@t_2");
    sh(ws.path, "worktree", "add", wt, "-b", "agent/builder@task@t_2");
    await workspaces.cleanup(ws, wt);
    expect(existsSync(ws.path)).toBe(false);
    expect(existsSync(wt)).toBe(false);
    expect(
      sh(repo, "worktree", "list", "--porcelain").split("\n\n"),
    ).toHaveLength(1);
    expect(sh(repo, "branch", "--list", "agent/builder@task@t_2")).toBe("");
  });

  it("names the ref when it is not in the repo", async () => {
    await expect(
      workspaces.create({
        runId: "e_1",
        caseId: "c",
        trial: 1,
        workspace: { kind: "repo", path: repo, ref: "deadbeef" },
      }),
    ).rejects.toThrow("deadbeef");
  });

  it("names the repo when it does not exist", async () => {
    await expect(
      workspaces.create({
        runId: "e_1",
        caseId: "c",
        trial: 1,
        workspace: { kind: "repo", path: join(tmp, "missing"), ref: first },
      }),
    ).rejects.toThrow("missing");
  });
});

describe("git reads", () => {
  it("lists what changed against the base: commits, edits and new files", async () => {
    const dir = join(tmp, "work");
    mkdirSync(dir);
    sh(dir, "init", "-b", "main");
    put(dir, "src/a.ts", "a");
    put(dir, "src/b.ts", "b");
    const base = commitAll(dir, "base");
    put(dir, "src/a.ts", "a2");
    commitAll(dir, "edit a");
    put(dir, "src/b.ts", "b2"); // uncommitted
    put(dir, "test/new.test.ts", "n"); // untracked
    expect((await git.changedFiles(dir, base)).sort()).toEqual([
      "src/a.ts",
      "src/b.ts",
      "test/new.test.ts",
    ]);
  });

  it("lists both paths of a moved file", async () => {
    const dir = join(tmp, "work");
    mkdirSync(dir);
    sh(dir, "init", "-b", "main");
    put(dir, "protected/x.ts", "same content in a file long enough to match");
    const base = commitAll(dir, "base");
    sh(dir, "mv", "protected/x.ts", "src-x.ts");
    expect((await git.changedFiles(dir, base)).sort()).toEqual([
      "protected/x.ts",
      "src-x.ts",
    ]);
  });

  it("lists nothing for a clean tree at the base", async () => {
    const dir = join(tmp, "work");
    mkdirSync(dir);
    sh(dir, "init", "-b", "main");
    put(dir, "a", "a");
    const base = commitAll(dir, "base");
    expect(await git.changedFiles(dir, base)).toEqual([]);
  });

  it("gives the commit the checkout is at, its tree, and whether the folder is dirty", () => {
    const dir = join(tmp, "work");
    mkdirSync(dir);
    sh(dir, "init", "-b", "main");
    put(dir, "agents/builder/agent.md", "x");
    put(dir, "agents/other/agent.md", "y");
    commitAll(dir, "one");
    put(dir, "agents/other/agent.md", "y2");
    const two = commitAll(dir, "two");
    const tree = sh(dir, "rev-parse", `${two}^{tree}`);
    const builder = join(dir, "agents/builder");
    // The commit the cases are read from, not the last one that touched the folder.
    expect(git.version(builder)).toEqual({ sha: two, tree, dirty: false });
    put(dir, "agents/builder/agent.md", "x2");
    expect(git.version(builder)).toEqual({ sha: two, tree, dirty: true });
    // A change elsewhere does not make this folder dirty.
    put(dir, "agents/builder/agent.md", "x");
    put(dir, "agents/other/agent.md", "dirty");
    expect(git.version(builder).dirty).toBe(false);
  });

  it("has no sha or tree outside a repo", () => {
    expect(git.version(tmp)).toEqual({ sha: null, tree: null, dirty: false });
  });
});
