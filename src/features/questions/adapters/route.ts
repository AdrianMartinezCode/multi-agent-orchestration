import type { Hono } from "hono";
import type { EventPublisher } from "../../../ports/events.ts";
import {
  AnswerError,
  type AnswerPorts,
  answerQuestion,
} from "../app/answer.ts";
import { confirmProposal } from "../app/relay.ts";

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * `GET /api/questions` lists pending questions; `POST /api/questions/:id`
 * with `{ choices?, text? }` answers one (ADR 0055).
 */
export function questionRoutes(
  app: Hono,
  deps: { store: AnswerPorts; events?: EventPublisher },
): void {
  app.get("/api/questions", (c) => c.json(deps.store.questions.pending()));

  app.post("/api/questions/:id", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const { choices, text } = body ?? {};
    if (
      !body ||
      (choices !== undefined && !strings(choices)) ||
      (text !== undefined && typeof text !== "string")
    ) {
      return c.json(
        { error: 'expected JSON { "choices"?: string[], "text"?: string }' },
        400,
      );
    }
    try {
      const { question } = answerQuestion(deps, c.req.param("id"), {
        ...(choices !== undefined && { choices }),
        ...(text !== undefined && { text }),
      });
      return c.json(question);
    } catch (e) {
      if (e instanceof AnswerError)
        return c.json({ error: e.message }, e.status);
      throw e;
    }
  });

  // The human's click on a relayed answer (ADR 0144). Page token only, like
  // every /api route: an outside session's token is refused before this runs.
  app.post("/api/questions/:id/confirm", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      proposedAt?: unknown;
    } | null;
    if (typeof body?.proposedAt !== "string") {
      return c.json({ error: 'expected JSON { "proposedAt": string }' }, 400);
    }
    try {
      const { question } = confirmProposal(
        deps,
        c.req.param("id"),
        body.proposedAt,
      );
      return c.json(question);
    } catch (e) {
      if (e instanceof AnswerError)
        return c.json({ error: e.message }, e.status);
      throw e;
    }
  });
}
