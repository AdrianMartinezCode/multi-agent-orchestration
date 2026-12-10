// Tasks over HTTP (ADR 0070): the page lists, creates and watches tasks as
// the human; an outside session's monitor streams its milestones as text.
import type { Context, Hono } from "hono";
import { streamSSE, stream as textStream } from "hono/streaming";
import { cancelThread } from "../cancel.ts";
import {
  type Claim,
  claimSubscriptions,
  isSessionId,
  waitNotices,
} from "../notices.ts";
import { isFinal } from "../store/tasks.ts";
import { feedSince } from "../task-feed.ts";
import {
  createTask,
  replyTask,
  TaskError,
  type TaskServiceDeps,
} from "../task-service.ts";
import { RunReader } from "../workflow-runs.ts";
import { bearer } from "./auth.ts";
import { HEARTBEAT_MS } from "./sse.ts";

/** How often streams look at the store for new task events. */
export const TASK_POLL_MS = 500;

const STATUS = { not_found: 404, denied: 403, bad_request: 400 } as const;

async function body(c: Context): Promise<Record<string, unknown>> {
  const b = await c.req.json().catch(() => null);
  return typeof b === "object" && b !== null && !Array.isArray(b)
    ? (b as Record<string, unknown>)
    : {};
}

function fail(c: Context, e: unknown) {
  if (e instanceof TaskError)
    return c.json({ error: e.message }, STATUS[e.code]);
  throw e;
}

/** Waits `ms`, or less if the client leaves. */
const pause = (ms: number, closed: Promise<void>) =>
  Promise.race([new Promise((r) => setTimeout(r, ms)), closed]);

export function taskRoutes(
  app: Hono,
  deps: TaskServiceDeps & { pollMs?: number },
): void {
  const { store } = deps;
  const pollMs = deps.pollMs ?? TASK_POLL_MS;
  // `workflow` and `step` are derived on the way out, never stored (ADR 0115).
  const reader = () => new RunReader(store, deps.agentsDir);

  app.get("/api/tasks", (c) => {
    const limit = Number(c.req.query("limit") ?? 100);
    if (!Number.isInteger(limit) || limit <= 0) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    const runs = reader();
    return c.json(store.tasks.list({ limit }).map((t) => runs.annotate(t)));
  });

  app.get("/api/tasks/:id", (c) => {
    const id = c.req.param("id");
    const task = store.tasks.get(id);
    if (!task) return c.json({ error: `no task ${id}` }, 404);
    const runs = reader();
    return c.json({
      task: runs.annotate(task),
      events: store.tasks.events(id, 0, 10_000),
      children: store.tasks.children(id).map((t) => runs.annotate(t)),
      chain: store.tasks
        .chain(id)
        .slice(1)
        .map((t) => runs.annotate(t)),
    });
  });

  // The human hands an agent a task from the page (ADR 0066's service).
  app.post("/api/tasks", async (c) => {
    const { agent, input, workspace } = await body(c);
    if (
      typeof agent !== "string" ||
      typeof input !== "string" ||
      (workspace !== undefined && typeof workspace !== "string")
    ) {
      return c.json(
        {
          error:
            'expected JSON { "agent": string, "input": string, "workspace"?: string }',
        },
        400,
      );
    }
    try {
      const req = { agent, input, ...(workspace && { workspace }) };
      const task = await createTask(deps, "human", req);
      return c.json(reader().annotate(task), 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/api/tasks/:id/reply", async (c) => {
    const { message } = await body(c);
    if (typeof message !== "string" || message.trim() === "") {
      return c.json({ error: 'expected JSON { "message": string }' }, 400);
    }
    try {
      const task = await replyTask(deps, "human", c.req.param("id"), message);
      return c.json(reader().annotate(task));
    } catch (e) {
      return fail(c, e);
    }
  });

  // The human may stop any task: the same as cancelling its thread (ADR 0058).
  app.post("/api/tasks/:id/cancel", (c) => {
    const task = store.tasks.get(c.req.param("id"));
    if (!task) return c.json({ error: "no such task" }, 404);
    cancelThread(
      {
        store,
        ...(deps.events && { events: deps.events }),
        ...(deps.cancels && { cancels: deps.cancels }),
      },
      task.thread,
    );
    const after = store.tasks.get(task.id);
    return c.json(after ? reader().annotate(after) : after);
  });

  /**
   * SSE of one task's events from `Last-Event-ID` (or `?after=`), each with
   * `id: <seq>` so the browser resumes where it stopped. Ends once the task
   * is final and every event is sent.
   */
  app.get("/api/tasks/:id/stream", (c) => {
    const id = c.req.param("id");
    if (!store.tasks.get(id)) return c.json({ error: `no task ${id}` }, 404);
    const from = Number(
      c.req.header("last-event-id") ?? c.req.query("after") ?? 0,
    );
    return streamSSE(c, async (stream) => {
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      let left = false;
      void closed.then(() => {
        left = true;
      });
      let cursor = Number.isFinite(from) ? from : 0;
      let quiet = 0;
      while (!left) {
        const events = store.tasks.events(id, cursor);
        for (const e of events) {
          await stream.writeSSE({
            id: String(e.seq),
            event: "task_event",
            data: JSON.stringify(e),
          });
          cursor = e.seq;
        }
        if (
          events.length === 0 &&
          isFinal(store.tasks.get(id)?.state ?? "failed")
        ) {
          break;
        }
        quiet = events.length > 0 ? 0 : quiet + pollMs;
        if (quiet >= HEARTBEAT_MS) {
          await stream.write(": ping\n\n");
          quiet = 0;
        }
        await pause(pollMs, closed);
      }
    });
  });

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
        deps.agentsDir,
        { caller: `external:${external.name}`, session },
        claim,
      ),
    );
  });
}
