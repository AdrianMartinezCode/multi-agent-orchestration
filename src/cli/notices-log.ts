// The waiter's own log (ADR 0140): one `time pid event detail` line per
// event in `data/notices/<session>.log`, so a session that stopped being
// woken leaves a reason. Rotated to `.log.1` once past 64 KB.
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

export const LOG_MAX_BYTES = 64 * 1024;

export const logFile = (session: string) =>
  join("data", "notices", `${session}.log`);

/** Appends one line; never throws, a log must not stop a waiter. */
export function logWaiter(
  root: string,
  session: string,
  event: string,
  detail = "",
): void {
  try {
    const path = join(root, logFile(session));
    mkdirSync(join(root, "data", "notices"), { recursive: true });
    try {
      if (statSync(path).size > LOG_MAX_BYTES) renameSync(path, `${path}.1`);
    } catch {
      // No log yet.
    }
    const line = [new Date().toISOString(), process.pid, event, detail]
      .join(" ")
      .trimEnd();
    appendFileSync(path, `${line}\n`);
  } catch {
    // Best effort.
  }
}
