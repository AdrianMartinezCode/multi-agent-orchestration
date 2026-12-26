// Tasks over HTTP (ADR 0070, 0138): the page lists, creates and watches tasks
// as the human.
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  HEARTBEAT_MS,
  pause,
  TASK_POLL_MS,
} from "../../../adapters/http/sse.ts";
import { cancelThread } from "../../../core/app/cancel.ts";
import { RunReader } from "../../../core/app/queries/workflow-runs.ts";
import {
  createTask,
  replyTask,
  TaskError,
  type TaskServiceDeps,
} from "../../../core/app/task-service.ts";
import { isFinal } from "../../../core/domain/task.ts";

const STATUS = {
  not_found: 404,
  denied: 403,
  bad_request: 400,
  conflict: 409,
} as const;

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

export function taskRoutes(app: Hono, deps: TaskServiceDeps): void {
  const { store } = deps;
  // The human's calls come in over the HTTP API (ADR 0128).
  const http: TaskServiceDeps = { ...deps, path: "http" };
  const pollMs = deps.pollMs ?? TASK_POLL_MS;
  // `workflow` and `step` are derived on the way out, never stored (ADR 0115).
  const reader = () => new RunReader(store, deps.definitions);

  app.get("/api/tasks", (c) => {
    const limit = Number(c.req.query("limit") ?? 100);
    if (!Number.isInteger(limit) || limit <= 0) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    const runs = reader();
    // An unfinished task may wait for the human: it is never cut off.
    const tasks = store.tasks.list({ limit, allUnfinished: true });
    return c.json(tasks.map((t) => runs.annotate(t)));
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
      const task = await createTask(http, "human", req);
      return c.json(reader().annotate(task), 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/api/tasks/:id/reply", async (c) => {
    const { message, asked } = await body(c);
    if (typeof message !== "string" || message.trim() === "") {
      return c.json({ error: 'expected JSON { "message": string }' }, 400);
    }
    if (asked !== undefined && !Number.isInteger(asked)) {
      return c.json({ error: "asked must be an integer" }, 400);
    }
    try {
      const id = c.req.param("id");
      const seq = asked as number | undefined;
      const task = await replyTask(http, "human", id, message, seq);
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
}
