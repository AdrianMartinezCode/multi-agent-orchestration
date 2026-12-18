import { statSync } from "node:fs";
import type { Clock } from "../../../ports/clock.ts";
import type { EventPublisher } from "../../../ports/events.ts";

const WATCH_MS = 1000;

const mtimeOf = (file: string): number | null => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
};

/**
 * Says `plugins_changed` when `data/plugins.json` changes under the server: the
 * CLI is another process, so its writes never touch this one's event bus. A
 * poll of one file's mtime each second, not a file watcher (ADR 0154, decision
 * 5). Returns the stop function.
 */
export function watchRegistryFile(
  file: string,
  events: EventPublisher,
  clock: Clock,
): () => void {
  let seen = mtimeOf(file);
  return clock.every(WATCH_MS, () => {
    const now = mtimeOf(file);
    if (now === seen) return;
    seen = now;
    events.emit({ type: "plugins_changed" });
  });
}
