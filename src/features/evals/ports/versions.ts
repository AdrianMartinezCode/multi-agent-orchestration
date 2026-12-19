import type { VersionMarker } from "../domain/scorecard.ts";

/** Where a target's versions come from: the commits that touched its folder (ADR 0162 §2). */
export interface VersionSource {
  /** Newest first; `since` is an ISO time. Empty when `dir` is not in a repo. */
  commits(dir: string, since?: string): VersionMarker[];
}
