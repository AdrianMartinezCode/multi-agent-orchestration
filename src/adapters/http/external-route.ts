// An outside caller's session plumbing over HTTP (ADR 0070, 0118, 0124): its
// milestone stream, its notices and the subscriptions its Stop hook claims.
// The /api/tasks routes are the tasks feature's (ADR 0138).
import type { Context, Hono } from "hono";
import { stream as textStream } from "hono/streaming";
import {
  type Claim,
  claimSubscriptions,
  isSessionId,
  type NoticeStore,
  waitNotices,
} from "../../core/app/notices.ts";
import { feedSince } from "../../core/app/task-feed.ts";
import type { Clock } from "../../ports/clock.ts";
import type { Definitions } from "../../ports/definitions.ts";
import type { Repositories } from "../../ports/store/store.ts";
import { bearer } from "./auth.ts";
import { pause, TASK_POLL_MS } from "./sse.ts";

async function body(c: Context): Promise<Record<string, unknown>> {
  const b = await c.req.json().catch(() => null);
  return typeof b === "object" && b !== null && !Array.isArray(b)
    ? (b as Record<string, unknown>)
    : {};
}

export function externalRoutes(
  app: Hono,
  deps: {
    store: NoticeStore & Pick<Repositories, "externals" | "tasks">;
    definitions: Definitions;
    clock: Clock;
    pollMs?: number;
  },
): void {
  const { store } = deps;
  const pollMs = deps.pollMs ?? TASK_POLL_MS;

  /**
   * `GET /external/stream`: an outside caller's milestones as plain text, one
   * line each, from now on (ADR 0070). A Claude Code plugin monitor runs
   * `curl -N` on it; each line reaches the session as a notification.
   */
  app.get("/external/stream", (c) => {
    const external = store.externals.byToken(bearer(c));
    if (!external) return c.json({ error: "missing or bad token" }, 401);
    const caller = `external:${external.name}` as const;
    c.header("content-type", "text/plain; charset=utf-8");
    c.header("cache-control", "no-cache");
    return textStream(c, async (stream) => {
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      let left = false;
      void closed.then(() => {
        left = true;
      });
      let cursor = store.tasks.latestCursor();
      while (!left) {
        const feed = feedSince(store, caller, cursor);
        cursor = feed.cursor;
        for (const line of feed.lines) await stream.write(`${line}\n`);
        await pause(pollMs, closed);
      }
    });
  });

  /**
   * `GET /external/notices?session=<id>&wait=<s>`: waits for a notice that
   * wakes the session, then hands over and marks told every pending one
   * (ADR 0118). `pnpm cli wait-notices` calls it from a Stop hook.
   */
  app.get("/external/notices", async (c) => {
    const external = store.externals.byToken(bearer(c));
    if (!external) return c.json({ error: "missing or bad token" }, 401);
    const session = c.req.query("session") ?? "";
    if (session && !isSessionId(session)) {
      return c.json({ error: "bad session" }, 400);
    }
    const wait = Number(c.req.query("wait") ?? 0);
    if (!Number.isFinite(wait) || wait < 0) {
      return c.json({ error: "wait must be a number >= 0" }, 400);
    }
    const result = await waitNotices(
      store,
      { caller: `external:${external.name}`, session },
      {
        waitSeconds: wait,
        pollMs: Math.max(pollMs, 250),
        signal: c.req.raw.signal,
        clock: deps.clock,
      },
    );
    return c.json(result);
  });

  /**
   * `POST /external/subscriptions` `{ session, subscribe: [{ target, level? }],
   * unsubscribe: [target] }`: the Stop hook hands over what the session's
   * transcript shows it created or followed through a bridge that sent no
   * session id (ADR 0124).
   */
  app.post("/external/subscriptions", async (c) => {
    const external = store.externals.byToken(bearer(c));
    if (!external) return c.json({ error: "missing or bad token" }, 401);
    const b = await body(c);
    const session = typeof b.session === "string" ? b.session : "";
    if (!isSessionId(session)) return c.json({ error: "bad session" }, 400);
    const subs = Array.isArray(b.subscribe) ? b.subscribe : [];
    const unsubs = Array.isArray(b.unsubscribe) ? b.unsubscribe : [];
    const claim: Claim = {
      subscribe: subs.flatMap((s) => {
        const o = s as { target?: unknown; level?: unknown };
        if (typeof o?.target !== "string") return [];
        const level =
          o.level === "all" ? ("all" as const) : ("actionable" as const);
        return [{ target: o.target, level }];
      }),
      unsubscribe: unsubs.filter((t): t is string => typeof t === "string"),
    };
    return c.json(
      claimSubscriptions(
        store,
        deps.definitions,
        { caller: `external:${external.name}`, session },
        claim,
      ),
    );
  });
}
