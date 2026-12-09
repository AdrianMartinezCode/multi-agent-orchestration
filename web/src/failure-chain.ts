import { shortenPaths } from "./format.ts";
import type { Row } from "./model.ts";

export type ChainStep = { n: number; reason: string };

/**
 * The released attempts of one message, in order. The page's own live rows win
 * (they are the same attempts, seen as they happened); after a reload the
 * store's `attemptErrors` are the source (ADR 0113).
 */
export function failureChain(
  rows: Row[],
  messageId: string,
  stored: readonly string[] = [],
): ChainStep[] {
  const live = rows.filter(
    (r) =>
      r.type === "failure" &&
      r.status === "released" &&
      r.messageId === messageId,
  );
  const reasons =
    live.length > 0
      ? live.map((r) => (r.type === "failure" ? (r.error ?? "released") : ""))
      : stored;
  return reasons.map((reason, i) => ({
    n: i + 1,
    reason: shortenPaths(reason),
  }));
}
