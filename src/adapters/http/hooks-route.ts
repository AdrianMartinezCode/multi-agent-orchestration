import type { Context, Hono } from "hono";
import { newThread } from "../../core/app/post.ts";
import type { Webhook } from "../../core/domain/sources.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Ids } from "../../ports/ids.ts";
import type { MessageQueue } from "../../ports/store/queue.ts";
import { bearer } from "./auth.ts";

/** Webhook bodies above this many bytes are refused. */
export const MAX_HOOK_BYTES = 64 * 1024;

/**
 * `POST /hooks/:name` (ADR 0038): a local webhook. `Authorization: Bearer
 * <secret>` must match the source's secret; the body becomes an `event`
 * message from `source:<name>` in a new thread. An unknown source and a wrong
 * secret get the same 401, so names cannot be probed.
 */
export function hookRoutes(
  app: Hono,
  deps: {
    store: Pick<MessageQueue, "enqueue">;
    definitions: Definitions;
    events: EventPublisher;
    ids: Ids;
    webhooks: Map<string, Webhook>;
  },
): void {
  app.post("/hooks/:name", async (c) => {
    const hook = deps.webhooks.get(c.req.param("name"));
    if (!hook || !deps.ids.sameToken(bearer(c), hook.secret)) {
      return c.json({ error: "unknown source or bad secret" }, 401);
    }
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > MAX_HOOK_BYTES) return tooLarge(c);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > MAX_HOOK_BYTES) return tooLarge(c);
    if (!deps.definitions.hasAgent(hook.to)) {
      return c.json({ error: `unknown agent '${hook.to}'` }, 404);
    }
    const message = deps.store.enqueue({
      thread: newThread(deps.ids),
      from: `source:${hook.name}`,
      to: hook.to,
      kind: "event",
      body: new TextDecoder().decode(bytes),
      hops: 0,
    });
    deps.events.emit({ type: "message_queued", message });
    return c.json({ id: message.id, thread: message.thread }, 202);
  });
}

const tooLarge = (c: Context) =>
  c.json({ error: `body over ${MAX_HOOK_BYTES} bytes` }, 413);
