// An isolated project root for `pnpm sandbox:ui` (ADR 0101). The agents'
// `workspace: .` is the repo of their definitions folder, so a server started on
// the checkout's own `agentbus/agents/` makes its worktrees and `agent/<agent>@<thread>`
// branches in the checkout's git repository. Every sandbox run uses the same
// seeded thread names, so the second run (and any run beside another) fails
// with "branch already used by worktree". Here the definitions are linked into
// a folder of the run's own, which is its own git repository, so each run's
// branches live and die with `rm -rf` of the run folder.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DEFINITIONS_DIR } from "../../src/core/plugin/domain/model/plugin-root.ts";

/** What the server reads from the definitions folder: agents, rules and config. */
const LINKED = ["agents", "teams", "rules", "shared", "config", "user"];

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=sandbox", "-c", "user.email=sandbox@localhost", ...args],
    { cwd, stdio: "pipe" },
  );

/** A folder with one commit, as a git repository of its own. */
export function initRepo(dir: string, file: string, text: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), text);
  gitIn(dir, "init", "-q");
  gitIn(dir, "add", file);
  gitIn(dir, "commit", "-q", "-m", "sandbox");
}

/**
 * `<root>/project`: the checkout's definitions linked in, a git repository
 * (the agents' `workspace: .`) and `data/sandbox` as another (the
 * researcher's). Replaces what was there. Returns the project folder.
 */
export function sandboxProject(
  root: string,
  repo: string,
  omitProfiles: string[] = [],
): string {
  const project = resolve(root, "project");
  rmSync(project, { recursive: true, force: true });
  const definitions = join(project, DEFINITIONS_DIR);
  mkdirSync(definitions, { recursive: true });
  for (const name of LINKED) {
    const target = resolve(repo, DEFINITIONS_DIR, name);
    if (existsSync(target)) symlinkSync(target, join(definitions, name));
  }
  // The eval profiles are copied, not linked, so the demo can leave some out:
  // the agents that name them then show the "profile missing" state.
  const evals = resolve(repo, DEFINITIONS_DIR, "evals");
  if (existsSync(evals)) {
    cpSync(evals, join(definitions, "evals"), {
      recursive: true,
      filter: (src) =>
        !omitProfiles.some((p) => src.endsWith(`profiles/${p}.md`)),
    });
  }
  initRepo(project, "README.md", "The workspace of a sandbox run.\n");
  return project;
}
