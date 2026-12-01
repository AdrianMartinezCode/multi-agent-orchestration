import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { EventBus, LiveEvent } from "../events.ts";

/** Comment line sent while idle so proxies and the browser keep the connection. */
export const HEARTBEAT_MS = 15_000;

/**
 * `GET /api/events`: one SSE message per live event (`event: <type>`, `data: <json>`).
 * No replay: a client that reconnects reloads history from `/api/log` (ADR 0017).
 */
export function liveEvents(c: Context, bus: EventBus): Response {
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
