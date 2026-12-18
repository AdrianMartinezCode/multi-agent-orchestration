import type { EventPublisher } from "../../../ports/events.ts";
import type { PluginEntry } from "../domain/plugin.ts";
import type { PluginRegistry } from "../ports/registry.ts";

/** A registry that says `plugins_changed` on the live events after each write (ADR 0154). */
export class EmittingRegistry implements PluginRegistry {
  constructor(
    private readonly inner: PluginRegistry,
    private readonly events: EventPublisher,
  ) {}

  read(): PluginEntry[] {
    return this.inner.read();
  }

  write(entries: PluginEntry[]): void {
    this.inner.write(entries);
    this.events.emit({ type: "plugins_changed" });
  }
}
