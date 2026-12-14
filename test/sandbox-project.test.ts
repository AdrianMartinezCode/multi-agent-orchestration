import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initRepo, sandboxProject } from "../scripts/lib/sandbox-project.ts";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { ensureWorktree } from "../src/adapters/git/worktree.ts";

// `pnpm sandbox:ui` runs share the checkout's git repository unless each gets
// a project of its own: the second run's `agent/<agent>@<thread>` branch is
// still held by the first run's worktree.

let repo: string;
let runs: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sandbox-project-repo-"));
  runs = mkdtempSync(join(tmpdir(), "sandbox-project-runs-"));
  initRepo(repo, "README.md", "the checkout\n");
  for (const [id, workspace] of [
    ["lead", "."],
    ["researcher", "data/sandbox"],
  ] as const) {
    mkdirSync(join(repo, "agents", id), { recursive: true });
    writeFileSync(
      join(repo, "agents", id, "agent.md"),
      `---\nroute: claude-code\nworkspace: ${workspace}\nkind: instantiated\n---\nYou are ${id}.\n`,
    );
  }
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(runs, { recursive: true, force: true });
});

/** Starts what a sandbox run starts: its project, then a turn's worktree for `lead`. */
function turn(run: string) {
  const root = join(runs, run);
  const project = sandboxProject(root, repo);
  const lead = loadAgents(join(project, "agents"))
    .find((a) => a.id === "lead")
    ?.load();
  if (!lead?.workspace) throw new Error("lead has no workspace");
  return {
    project,
    workspace: lead.workspace,
    worktree: ensureWorktree(
      "lead",
      lead.workspace,
      join(root, "worktrees"),
      "t-demo-team",
    ),
  };
}

describe("sandbox project", () => {
  it("is needed: two runs on the checkout's own repository collide", () => {
    ensureWorktree("lead", repo, join(runs, "a", "worktrees"), "t-demo-team");
    expect(() =>
      ensureWorktree("lead", repo, join(runs, "b", "worktrees"), "t-demo-team"),
    ).toThrow(/already/);
  });

  it("makes the agents' workspace a git repository of the run's own", () => {
    const { project, workspace } = turn("a");
    expect(workspace).toBe(project);
    expect(git(project, "rev-parse", "--show-toplevel")).toBe(project);
  });

  it("puts the researcher's data/sandbox workspace inside the project", () => {
    const project = sandboxProject(join(runs, "a"), repo);
    const researcher = loadAgents(join(project, "agents"))
      .find((a) => a.id === "researcher")
      ?.load();
    expect(researcher?.workspace).toBe(join(project, "data", "sandbox"));
    // seed-demo --workspace makes it a repository.
    initRepo(join(project, "data", "sandbox"), "hello.js", "1\n");
    expect(() =>
      ensureWorktree(
        "researcher",
        join(project, "data", "sandbox"),
        join(runs, "a", "worktrees"),
        "t-demo-plan",
      ),
    ).not.toThrow();
  });

  it("lets a second run start the same agent and thread as the first", () => {
    turn("a");
    // The first run's worktree is still there, as when two runs overlap.
    expect(() => turn("b")).not.toThrow();
  });

  it("leaves no branch in the checkout's repository", () => {
    turn("a");
    expect(git(repo, "branch", "--list", "agent/*")).toBe("");
    expect(git(repo, "worktree", "list")).not.toContain("t-demo-team");
  });
});
