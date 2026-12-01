import { serve } from "@hono/node-server";
import type { Hono } from "hono";

/** Listens on 127.0.0.1 only (ADR 0005). Resolves once the port is open. */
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
            }),
        }),
    );
    server.once("error", reject);
  });
}
