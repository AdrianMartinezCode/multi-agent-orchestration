// Feedback over HTTP (ADR 0126): the human rates a finished task from the
// page or a script, and reads all feedback with what was done about it.
import type { Context, Hono } from "hono";
import { bearer } from "../../../adapters/http/auth.ts";
import {
  TaskError,
  type TaskServiceDeps,
} from "../../../core/app/task-service.ts";
import { parseReactionsBody, readReactions } from "../app/reactions.ts";
import { giveFeedback, listFeedback } from "../app/service.ts";
import { feedbackView } from "../app/view.ts";
import type { ReactionReader } from "../ports/reader.ts";

const STATUS = {
  not_found: 404,
  denied: 403,
  bad_request: 400,
  conflict: 409,
} as const;

let reader: ReactionReader | null = null;

/**
 * Sets (or with null clears) the reader `POST /external/reactions` uses. The
 * feature's `onStart` sets the `claude` one, so a route in a test or a process
 * that never started reads nothing (ADR 0172).
 */
export function setReactionReader(next: ReactionReader | null): void {
  reader = next;
}

function fail(c: Context, e: unknown) {
  if (e instanceof TaskError)
    return c.json({ error: e.message }, STATUS[e.code]);
  throw e;
}

export function feedbackRoutes(app: Hono, deps: TaskServiceDeps): void {
  app.get("/api/feedback", (c) => {
    const limit = Number(c.req.query("limit") ?? 50);
    if (!Number.isInteger(limit) || limit <= 0) {
      return c.json({ error: "limit must be a positive integer" }, 400);
    }
    try {
      const task = c.req.query("task");
      const agent = c.req.query("agent");
      const status = c.req.query("status");
      return c.json(
        listFeedback(deps.store, "human", {
          limit,
          ...(task && { taskId: task }),
          ...(agent && { agent }),
          ...(status && { status }),
        }),
      );
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/api/feedback/:id", (c) => {
    const f = deps.store.feedback.get(c.req.param("id"));
    if (!f) return c.json({ error: "no such feedback" }, 404);
    return c.json(feedbackView(deps.store, f));
  });

  /**
   * `POST /external/reactions` `{ session, tasks, messages: [{ uuid, at, prevAt?,
   * text }] }`: the Stop hook hands over what the human wrote after a task
   * ended (ADR 0172). It answers 202 at once; the messages are read in the
   * background, and a failure is a line on stderr, never an answer.
   */
  app.post("/external/reactions", async (c) => {
    const external = deps.store.externals.byToken(bearer(c));
    if (!external) return c.json({ error: "missing or bad token" }, 401);
    const body = parseReactionsBody(await c.req.json().catch(() => null));
    if (typeof body === "string") return c.json({ error: body }, 400);
    const caller = `external:${external.name}` as const;
    const read = reader;
    if (!read) {
      process.stderr.write(
        "feedback: reaction_error: no reader on this server\n",
      );
    } else {
      void readReactions(
        { store: deps.store, reader: read, clock: deps.clock },
        caller,
        body,
      );
    }
    return c.json({ accepted: body.messages.length }, 202);
  });

  app.post("/api/tasks/:id/feedback", async (c) => {
    const b = await c.req.json().catch(() => null);
    if (typeof b !== "object" || b === null || Array.isArray(b)) {
      return c.json(
        {
          error:
            'expected JSON { "rating": "good"|"mixed"|"bad", "categories"?: string[], "comment"?: string, "expected"?: string }',
        },
        400,
      );
    }
    const body = b as Record<string, unknown>;
    try {
      const out = await giveFeedback(deps, "human", {
        taskId: c.req.param("id"),
        rating: body.rating,
        categories: body.categories,
        comment: body.comment,
        expected: body.expected,
      });
      return c.json(out, 201);
    } catch (e) {
      return fail(c, e);
    }
  });
}
