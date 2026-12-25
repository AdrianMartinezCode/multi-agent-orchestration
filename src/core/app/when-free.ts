import type { Clock } from "../../ports/clock.ts";

/** Between two attempts of a write that found the database locked. */
const RETRY_MS = 1000;

/** Another process held the write lock longer than the store waits for it (ADR 0187). */
export function isBusy(err: unknown): boolean {
  const code = err instanceof Error && (err as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("SQLITE_BUSY");
}

export function logBusy(what: string, err: unknown): void {
  process.stderr.write(`${what}: ${String(err)}; trying again\n`);
}

/**
 * Runs a store write, and again until the database is free (ADR 0187): a turn
 * that ended must not lose its commit, or it would run twice. `write` must do
 * nothing before its transaction, which rolled back when it throws busy. Any
 * other error is thrown.
 */
export async function whenFree<T>(
  clock: Pick<Clock, "sleep">,
  what: string,
  write: () => T,
): Promise<T> {
  for (;;) {
    try {
      return write();
    } catch (err) {
      if (!isBusy(err)) throw err;
      logBusy(what, err);
    }
    await clock.sleep(RETRY_MS);
  }
}
