// `land_plugin` (ADR 0160): the onboarder's commit on its task branch becomes
// the checkout's HEAD by fast-forward, after every check runs again at the
// moment of the merge. `prepare` names the checkout, the branch and the commit,
// so the approval covers that commit only; `execute` refuses, with its cause and
// without changing anything, unless the diff is only plain files below
// `.agentbus/` that the trust hash does not pin. Git runs through the
// self-update adapter's `Exec`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  isPluginCodePath,
  pluginCodeFiles,
} from "../../../adapters/definitions/plugin-code.ts";
import { worktreeName } from "../../../adapters/git/worktree.ts";
import { type Exec, execReal } from "../../../adapters/system/self-update.ts";
import type { ChainContext } from "../../../core/app/chain/types.ts";
import { bad } from "./args.ts";

const PLUGIN_DIR = ".agentbus";
const SYMLINK = "120000";
const GITLINK = "160000";

/** What `prepare` adds to the call: where, which branch, and which commit the grant covers. */
export type LandArgs = { branch: string; checkout: string; sha: string };

/** One changed path of `git diff --raw`, with both file modes. */
type Change = {
  oldMode: string;
  newMode: string;
  status: string;
  path: string;
};

const gitIn =
  (exec: Exec, checkout: string) =>
  (...args: string[]) =>
    exec("git", ["-C", checkout, ...args], checkout);

/** The task branch of the calling agent's thread, as `ensureWorktree` names it. */
function sourceBranch(ctx: ChainContext): string {
  return worktreeName(ctx.agentId, ctx.thread.id).branch;
}

/** The commit `refs/heads/<source>` points at in `checkout`, or undefined. */
function branchHead(
  git: ReturnType<typeof gitIn>,
  source: string,
): string | undefined {
  try {
    return git("rev-parse", "--verify", `refs/heads/${source}`);
  } catch {
    return undefined;
  }
}

/**
 * Resolves the checkout (the task's stored workspace), the caller's task branch
 * and its commit, or says why not. The result is the action's arguments.
 */
export function prepareLand(
  args: Record<string, unknown>,
  ctx: ChainContext,
  exec: Exec = execReal,
): LandArgs | { error: string } {
  const checkout = ctx.task?.workspace;
  if (checkout === undefined) {
    return {
      error: "land_plugin needs this task's workspace, and this task has none",
    };
  }
  let source: string;
  try {
    source = sourceBranch(ctx);
  } catch (e) {
    return { error: `land_plugin: ${(e as Error).message}` };
  }
  const sha = branchHead(gitIn(exec, checkout), source);
  if (sha === undefined) {
    return {
      error: `land_plugin: the caller's task branch '${source}' is missing in ${checkout}`,
    };
  }
  return { branch: String(args.branch), checkout, sha };
}

/** `git diff --raw -z`: `:<old mode> <new mode> <old id> <new id> <status>\0<path>\0` per change. */
function parseRaw(out: string): Change[] {
  const parts = out.split("\0").filter((p) => p !== "");
  const changes: Change[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [oldMode = "", newMode = "", , , status = ""] = (parts[i] ?? "")
      .replace(/^:/, "")
      .split(" ");
    changes.push({ oldMode, newMode, status, path: parts[i + 1] ?? "" });
  }
  return changes;
}

/** The files the trust hash pins in what `checkout` holds now: code the plugin's agents import counts too. */
function pinnedNow(checkout: string): Set<string> {
  const dir = join(checkout, PLUGIN_DIR);
  if (!existsSync(dir)) return new Set();
  return new Set(pluginCodeFiles(dir).map((f) => `${PLUGIN_DIR}/${f}`));
}

/** Why a changed path may not land, or undefined when it may. */
function problem(change: Change, pinned: Set<string>): string | undefined {
  const { path } = change;
  if (!path.startsWith(`${PLUGIN_DIR}/`)) {
    return `'${path}' is outside ${PLUGIN_DIR}/`;
  }
  if (change.oldMode === SYMLINK || change.newMode === SYMLINK) {
    return `'${path}' is a symlink`;
  }
  if (change.oldMode === GITLINK || change.newMode === GITLINK) {
    return `'${path}' is a gitlink (a submodule)`;
  }
  const rel = path.slice(PLUGIN_DIR.length + 1);
  if (isPluginCodePath(rel) || /\.pl$/i.test(rel) || pinned.has(path)) {
    return `'${path}' is code or rules the plugin's trust hash covers, so only a person adds it`;
  }
  return undefined;
}

/**
 * Runs every check again against `args.sha`, then fast-forwards the checkout to
 * it. Throws a `TaskError` naming the cause and changes nothing when a check fails.
 */
export function land(
  args: LandArgs,
  ctx: ChainContext,
  exec: Exec = execReal,
): { landed: string; branch: string; from: string; files: string[] } {
  const { branch, checkout, sha } = args;
  const git = gitIn(exec, checkout);
  const run = <T>(what: string, f: () => T): T => {
    try {
      return f();
    } catch (e) {
      const err = e as { stderr?: unknown; message: string };
      return bad(
        `land_plugin: ${what} failed: ${String(err.stderr ?? err.message).trim()}`,
      );
    }
  };

  const source = sourceBranch(ctx);
  if (branchHead(git, source) !== sha) {
    bad(
      `land_plugin: the task branch '${source}' moved since the approval, so ${sha} is not what it holds now; ask again`,
    );
  }
  const current = run("reading the checkout's branch", () =>
    git("branch", "--show-current"),
  );
  if (current !== branch) {
    bad(
      `land_plugin: the checkout is on '${current}', not '${branch}'; it lands only on the branch you named`,
    );
  }
  const status = run("reading the checkout's status", () =>
    git("status", "--porcelain", "--untracked-files=all"),
  );
  if (status !== "") {
    bad(
      `land_plugin: the checkout has uncommitted or untracked changes:\n${status}`,
    );
  }
  const from = run("reading HEAD", () => git("rev-parse", "HEAD"));
  let fastForward = true;
  try {
    git("merge-base", "--is-ancestor", "HEAD", sha);
  } catch (e) {
    if ((e as { status?: number }).status !== 1) {
      run("checking the ancestry", () => {
        throw e;
      });
    }
    fastForward = false;
  }
  if (!fastForward) {
    bad(
      `land_plugin: not a fast-forward: '${branch}' has commits that ${sha} does not contain`,
    );
  }
  const changes = parseRaw(
    run("reading the diff", () =>
      git("diff", "--no-renames", "-z", "--raw", "HEAD", sha),
    ),
  );
  if (changes.length === 0) {
    bad(`land_plugin: the task branch has no changes to land over '${branch}'`);
  }
  const pinned = pinnedNow(checkout);
  const refused = changes
    .map((c) => problem(c, pinned))
    .filter((p): p is string => p !== undefined);
  if (refused.length > 0) {
    bad(
      `land_plugin refuses this commit, which may add only plain files below ${PLUGIN_DIR}/: ${refused.join("; ")}`,
    );
  }
  run("the fast-forward", () => git("merge", "--ff-only", sha));
  return {
    landed: sha,
    branch,
    from,
    files: changes.map((c) => c.path),
  };
}
