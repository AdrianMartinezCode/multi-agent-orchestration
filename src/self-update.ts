// The server updates itself (ADR 0091): pull main into its own checkout,
// install and build what changed, then restart once running turns end.
import { execFileSync, spawn } from "node:child_process";

/** Runs a command in `cwd`; returns stdout, throws on a non-zero exit. */
export type Exec = (cmd: string, args: string[], cwd: string) => string;

const execReal: Exec = (cmd, args, cwd) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export type UpdateResult =
  | { status: "up-to-date"; head: string }
  | {
      status: "pulled";
      from: string;
      to: string;
      commits: string[];
      /** Steps run after the pull: an install, a page build. */
      steps: string[];
    };

/** The branch the server's checkout must be on. */
export const SERVER_BRANCH = "main";

/**
 * Pulls `origin main` into `root` (fast-forward only), then runs
 * `pnpm install --frozen-lockfile` when the lockfile or a package.json
 * changed and `pnpm build:web` when `web/` changed. Throws, before pulling,
 * when the checkout is on another branch or has changes to tracked files.
 */
export function pullUpdate(root: string, exec: Exec = execReal): UpdateResult {
  const branch = exec("git", ["branch", "--show-current"], root);
  if (branch !== SERVER_BRANCH) {
    throw new Error(
      `the server's checkout ${root} is on '${branch}', not '${SERVER_BRANCH}'`,
    );
  }
  const dirty = exec("git", ["status", "--porcelain", "-uno"], root);
  if (dirty !== "") {
    throw new Error(
      `the server's checkout ${root} has uncommitted changes:\n${dirty}`,
    );
  }
  const from = exec("git", ["rev-parse", "HEAD"], root);
  exec("git", ["pull", "--ff-only", "origin", SERVER_BRANCH], root);
  const to = exec("git", ["rev-parse", "HEAD"], root);
  if (from === to) return { status: "up-to-date", head: to };
  const changed = exec(
    "git",
    ["diff", "--name-only", `${from}..${to}`],
    root,
  ).split("\n");
  const commits = exec(
    "git",
    ["log", "--oneline", `${from}..${to}`],
    root,
  ).split("\n");
  const steps: string[] = [];
  if (
    changed.some((f) => f === "pnpm-lock.yaml" || f.endsWith("package.json"))
  ) {
    exec("pnpm", ["install", "--frozen-lockfile"], root);
    steps.push("pnpm install --frozen-lockfile");
  }
  if (changed.some((f) => f.startsWith("web/"))) {
    exec("pnpm", ["build:web"], root);
    steps.push("pnpm build:web");
  }
  return { status: "pulled", from, to, commits, steps };
}

/**
 * A restart someone asked for. `serve` stops claiming messages, waits for
 * running turns (at most `drainMs`), then starts a new server process with
 * the same arguments and exits.
 */
export class RestartRequest {
  private reason: string | null = null;

  request(reason: string): void {
    this.reason ??= reason;
  }

  get pending(): string | null {
    return this.reason;
  }

  clear(): void {
    this.reason = null;
  }
}

/** The one request of this process, shared by `serve` and agent tools. */
export const restart = new RestartRequest();

/** Most a restart waits for running turns before it goes ahead. */
export const DRAIN_MS = 15 * 60 * 1000;

/** Whether a service manager restarts this process when it exits (systemd sets INVOCATION_ID). */
export const supervised = (env: NodeJS.ProcessEnv = process.env) =>
  Boolean(env.INVOCATION_ID);

/**
 * Starts this same command again as a detached process (same Node flags,
 * so tsx keeps loading TypeScript) with this process's output. Under
 * systemd it does nothing: the unit restarts the server on exit
 * (`Restart=always`), and a child would die with the unit's processes.
 */
export function respawn(): void {
  if (supervised()) return;
  const child = spawn(
    process.execPath,
    [...process.execArgv, ...process.argv.slice(1)],
    {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: "inherit",
    },
  );
  child.unref();
}
