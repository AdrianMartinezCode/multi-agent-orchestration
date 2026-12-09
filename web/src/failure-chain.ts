import { shortenPaths } from "./format.ts";
import type { Row } from "./model.ts";

export type ChainStep = { n: number; reason: string };

/**
 * The released attempts the page saw for one message, in order. A reload
 * loses them (the store keeps only the last error), so the list may be empty.
 */
export function failureChain(rows: Row[], messageId: string): ChainStep[] {
  return rows
    .filter(
      (r) =>
        r.type === "failure" &&
        r.status === "released" &&
        r.messageId === messageId,
    )
    .map((r, i) => ({
      n: i + 1,
      reason: shortenPaths(r.type === "failure" ? (r.error ?? "released") : ""),
    }));
}
