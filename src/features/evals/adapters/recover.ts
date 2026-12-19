// The server-start hook of evals: marks the runs a dead process left `running`
// as `interrupted` (ADR 0162 §6), with the real process and clock.
import { hostname } from "node:os";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { markInterrupted } from "../app/recover.ts";

/** Whether a process with this pid exists: signal 0 throws ESRCH when it does not, EPERM when it is another user's. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function interruptDeadRuns(deps: TaskServiceDeps): void {
  markInterrupted({
    store: deps.store.evals,
    clock: deps.clock,
    proc: { host: hostname(), alive: pidAlive },
  });
}
