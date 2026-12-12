// The waiter's pid files (ADR 0118, 0140): one per session in
// `data/notices/`, so a new waiter can stop the session's previous one.
// A pid file can outlive its process, and the pid can be reused, so a pid is
// signalled only when its command line shows it is a waiter.
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const pidFile = (session: string) =>
  join("data", "notices", `${session}.pid`);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * True when `pid` runs `wait-notices` (Linux `/proc`). The session id is not
 * on the command line (the hook passes it on stdin), so the pid file, named
 * by session, is what ties a pid to a session.
 */
export function isWaiter(pid: number): boolean {
  try {
    const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    return args.includes("wait-notices");
  } catch {
    return false; // Gone, or no `/proc`: never signal what we cannot check.
  }
}

const pidIn = (path: string): number => {
  try {
    return Number(readFileSync(path, "utf8").trim()) || 0;
  } catch {
    return 0;
  }
};

/**
 * Stops the session's previous waiter, removes pid files of dead processes
 * and of processes that are not waiters, and records this one. Returns the
 * release that removes this waiter's pid file again.
 */
export function takeOver(root: string, session: string): () => void {
  const dir = join(root, "data", "notices");
  mkdirSync(dir, { recursive: true });
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".pid")) continue;
    const owner = file.slice(0, -".pid".length);
    const path = join(dir, file);
    const pid = pidIn(path);
    const waiter = pid > 0 && alive(pid) && isWaiter(pid);
    if (waiter && owner === session && pid !== process.pid) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    }
    if (!waiter) rmSync(path, { force: true });
  }
  const path = join(root, pidFile(session));
  writeFileSync(path, `${process.pid}\n`);
  return () => {
    if (pidIn(path) === process.pid) rmSync(path, { force: true });
  };
}
