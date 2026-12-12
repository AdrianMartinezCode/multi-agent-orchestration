import type { LiveEvent, LiveEventBody } from "../core/domain/events.ts";

export type LiveListener = (e: LiveEvent) => void;

/** Where the core says what the loop is doing; the page and the cancel registry listen. */
export interface EventPublisher {
  /** Stamps the body with the time and tells every listener. Never throws. */
  emit(body: LiveEventBody): void;
  /** Returns the unsubscribe function. */
  subscribe(listener: LiveListener): () => void;
}
