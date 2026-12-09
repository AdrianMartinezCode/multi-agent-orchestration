import { shortenPaths } from "./format.ts";
import type { FailureRow, Row } from "./model.ts";

/** Attempts a message gets before it fails for good. */
export const MAX_ATTEMPTS = 3;

const released = (r: Row): r is FailureRow =>
  r.type === "failure" && r.status === "released";

/** One row per message for its released turns, counting the attempts (ADR 0111). */
export function foldRetries(rows: Row[]): Row[] {
  const count = new Map<string, number>();
  const last = new Map<string, FailureRow>();
  for (const r of rows) {
    if (!released(r)) continue;
    count.set(r.messageId, (count.get(r.messageId) ?? 0) + 1);
    last.set(r.messageId, r);
  }
  const placed = new Set<string>();
  const out: Row[] = [];
  for (const r of rows) {
    if (!released(r)) {
      out.push(r);
      continue;
    }
    if (placed.has(r.messageId)) continue;
    placed.add(r.messageId);
    out.push({
      ...(last.get(r.messageId) ?? r),
      at: r.at,
      attempt: count.get(r.messageId) ?? 1,
      of: MAX_ATTEMPTS,
    });
  }
  return out;
}

export const retryText = (row: FailureRow): string =>
  `${row.agent} is retrying (${row.attempt ?? 1} of ${row.of ?? MAX_ATTEMPTS}): ${shortenPaths(row.error ?? "released")}`;
