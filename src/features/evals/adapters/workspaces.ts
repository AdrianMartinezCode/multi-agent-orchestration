// A fresh workspace per trial (ADR 0162 §4): a copy of `evals/fixtures/<name>/`
// as a new one-commit git repo, or a worktree of a repo at a commit to replay a
// past task. Both are repo tops under `<root>/<run>/<case>-<trial>`; the gate lets
// eval callers name folders under `/evals/workspaces/` only (rules/features/tasks.pl).
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { Workspace } from "../domain/case.ts";
import type { EvalWorkspaces, TrialWorkspace } from "../ports/runner.ts";

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]) =>
  (await run("git", args, { cwd, encoding: "utf8" })).stdout.trim();

/** Commits need an author; a fixture's has no real one. */
const IDENTITY = [
  "-c",
  "user.name=evals",
  "-c",
  "user.email=evals@localhost",
  "-c",
  "commit.gpgsign=false",
];

export class GitWorkspaces implements EvalWorkspaces {
  /**
   * `root` holds the trial folders (`<data>/evals/workspaces`), `fixturesDir`
   * the fixture folders (`<project>/evals/fixtures`).
   */
  constructor(
    private readonly root: string,
    private readonly fixturesDir: string,
  ) {}

  async create(req: {
    runId: string;
    caseId: string;
    trial: number;
    workspace: Workspace;
  }): Promise<TrialWorkspace> {
    const path = join(this.root, req.runId, `${req.caseId}-${req.trial}`);
    mkdirSync(join(path, ".."), { recursive: true });
    if (req.workspace.kind === "fixture") {
      return this.fromFixture(req.workspace.name, path);
    }
    return this.fromRepo(req.workspace.path, req.workspace.ref, path);
  }

  private async fromFixture(name: string, path: string) {
    const src = join(this.fixturesDir, name);
    if (!existsSync(src)) throw new Error(`fixture ${name} not found`);
    cpSync(src, path, {
      recursive: true,
      filter: (p) => basename(p) !== "node_modules" && basename(p) !== ".git",
    });
    await git(path, "init", "-b", "main");
    await git(path, "add", "-A");
    await git(path, ...IDENTITY, "commit", "-m", `fixture ${name}`);
    return { path, baseSha: await git(path, "rev-parse", "HEAD") };
  }

  private async fromRepo(repo: string, ref: string, path: string) {
    if (!existsSync(repo)) throw new Error(`repo ${repo} not found`);
    let sha: string;
    try {
      sha = await git(repo, "rev-parse", "--verify", `${ref}^{commit}`);
    } catch {
      throw new Error(`ref ${ref} not found in ${repo}`);
    }
    await git(repo, "worktree", "add", "--detach", path, sha);
    return { path, baseSha: sha, source: repo };
  }

  async cleanup(ws: TrialWorkspace, taskWorkdir: string | null): Promise<void> {
    const attempt = async (fn: () => Promise<unknown> | unknown) => {
      try {
        await fn();
      } catch {
        // Best effort: a leftover folder is the human's to prune.
      }
    };
    if (taskWorkdir) {
      let branch = "";
      await attempt(async () => {
        branch = await git(taskWorkdir, "branch", "--show-current");
      });
      await attempt(() =>
        git(ws.path, "worktree", "remove", "--force", taskWorkdir),
      );
      await attempt(() =>
        rmSync(taskWorkdir, { recursive: true, force: true }),
      );
      if (ws.source && branch !== "") {
        await attempt(() => git(ws.source as string, "branch", "-D", branch));
      }
    }
    if (ws.source) {
      await attempt(() =>
        git(ws.source as string, "worktree", "remove", "--force", ws.path),
      );
    }
    await attempt(() => rmSync(ws.path, { recursive: true, force: true }));
    if (ws.source) {
      await attempt(() => git(ws.source as string, "worktree", "prune"));
    }
  }
}
