import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { LiveEvent } from "../../core/domain/events.ts";
import type { EventPublisher } from "../../ports/events.ts";

/** Comment line sent while idle so proxies and the browser keep the connection. */
export const HEARTBEAT_MS = 15_000;

/** How often streams look at the store for new task events. */
export const TASK_POLL_MS = 500;

/** Waits `ms`, or less if the client leaves. */
export const pause = (ms: number, closed: Promise<void>) =>
  Promise.race([new Promise((r) => setTimeout(r, ms)), closed]);

/**
 * `GET /api/events`: one SSE message per live event (`event: <type>`, `data: <json>`).
 * No replay: a client that reconnects reloads history from `/api/log` (ADR 0017).
 */
export function liveEvents(c: Context, bus: EventPublisher): Response {
  return streamSSE(c, async (stream) => {
    // Registered first: the client may disconnect during the first write.
    const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
    // Writes are chained so events reach the client in emit order.
    let writing = Promise.resolve();
    const unsubscribe = bus.subscribe((e: LiveEvent) => {
      writing = writing
        .then(() => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }))
        .catch(() => stream.abort());
    });
    const heartbeat = setInterval(() => {
      writing = writing
        .then(() => stream.write(": ping\n\n"))
        .then(
          () => undefined,
          () => stream.abort(),
        );
    }, HEARTBEAT_MS);

    await stream.write(": connected\n\n").catch(() => stream.abort());
    await closed;
    clearInterval(heartbeat);
    unsubscribe();
  });
}
