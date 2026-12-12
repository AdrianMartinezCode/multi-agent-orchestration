import type { LiveEvent, LiveEventBody } from "../../core/domain/events.ts";
import type { EventPublisher, LiveListener } from "../../ports/events.ts";

/** In-process fan-out of live events. A throwing listener never breaks the emitter. */
export class EventBus implements EventPublisher {
  private readonly listeners = new Set<LiveListener>();

  emit(body: LiveEventBody): void {
    const event = { ...body, at: new Date().toISOString() } as LiveEvent;
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed SSE stream) must not fail a turn.
      }
    }
  }

  /** Returns the unsubscribe function. */
  subscribe(listener: LiveListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get size(): number {
    return this.listeners.size;
  }
}
