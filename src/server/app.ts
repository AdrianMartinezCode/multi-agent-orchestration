import { Hono } from "hono";
import { loadAgents } from "../agent.ts";
import type { EventBus } from "../events.ts";
import { postFromHuman, UnknownAgentError } from "../post.ts";
import type { Store } from "../store.ts";
import { localAccess } from "./auth.ts";

export type AppDeps = {
  store: Store;
  agentsDir: string;
  token: string;
  port: number;
  events?: EventBus;
};

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

/** The HTTP API. Pure Hono: tests call `app.request()` without opening a port. */
export function createApp(deps: AppDeps): Hono {
  const { store, agentsDir } = deps;
  const app = new Hono();
  app.use("*", localAccess(deps));

  app.get("/", (c) =>
    c.text("multi-agent-orquestration: the page arrives in iteration 2 E3.\n"),
  );

  app.get("/api/agents", (c) => {
    const queued = store.queuedCounts();
    return c.json(
      loadAgents(agentsDir).map((agent) => {
        try {
          const { id, name, model, canMessage } = agent.load();
          return { id, name, model, canMessage, queued: queued[id] ?? 0 };
        } catch (e) {
          // One broken agent.md must not hide the others.
          return {
            id: agent.id,
            error: errorMessage(e),
            queued: queued[agent.id] ?? 0,
          };
        }
      }),
    );
  });

  app.get("/api/log", (c) => {
    const thread = c.req.query("thread");
    const rawLimit = c.req.query("limit");
    const limit = rawLimit === undefined ? undefined : Number(rawLimit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    return c.json(
      store.log({
        ...(thread !== undefined && { thread }),
        ...(limit !== undefined && { limit }),
      }),
    );
  });

  app.post("/api/messages", async (c) => {
    const input = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const { to, body, thread } = input ?? {};
    if (
      typeof to !== "string" ||
      typeof body !== "string" ||
      (thread !== undefined && typeof thread !== "string")
    ) {
      return c.json(
        {
          error:
            'expected JSON { "to": string, "body": string, "thread"?: string }',
        },
        400,
      );
    }
    try {
      const msg = postFromHuman(store, agentsDir, { to, body, thread });
      return c.json({ id: msg.id, thread: msg.thread }, 201);
    } catch (e) {
      return c.json(
        { error: errorMessage(e) },
        e instanceof UnknownAgentError ? 404 : 400,
      );
    }
  });

  return app;
}
