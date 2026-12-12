import type { Server } from "node:http";
import { createServer } from "node:net";
import { serve } from "@hono/node-server";
import type { Hono } from "hono";

/**
 * Listens on 127.0.0.1 only (ADR 0005). Resolves once the port is open.
 * `close` stops listening and drops every open connection: live streams
 * (`/api/events`, `/external/stream`, task streams) never end on their own,
 * and `server.close()` alone waits for them forever (ADR 0109).
 */
export function listenLocal(
  app: Hono,
  port: number,
): Promise<{ close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = serve(
      { fetch: app.fetch, hostname: "127.0.0.1", port },
      () =>
        resolve({
          close: () =>
            new Promise((done) => {
              server.close(() => done());
              (server as Server).closeAllConnections();
            }),
        }),
    );
    server.once("error", reject);
  });
}

/**
 * A port on 127.0.0.1 that the OS reports free. The app needs its port before
 * it listens (the Host check), so the port is picked first and then reused.
 */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}
