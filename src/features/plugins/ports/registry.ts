// Where the registry lives (`data/plugins.json`, ADR 0154): read on every call,
// written whole.
import type { PluginEntry } from "../domain/plugin.ts";

export interface PluginRegistry {
  /** Every entry, in file order; empty when there is no file. Throws on a file that does not parse. */
  read(): PluginEntry[];
  /** Replaces the entries, atomically. */
  write(entries: PluginEntry[]): void;
}
