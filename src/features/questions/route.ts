import type { Hono } from "hono";
import type { EventPublisher } from "../../ports/events.ts";
import type { Store } from "../../ports/store/store.ts";
import { AnswerError, answerQuestion } from "./answer.ts";

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/**
 * `GET /api/questions` lists pending questions; `POST /api/questions/:id`
 * with `{ choices?, text? }` answers one (ADR 0055).
 */
export function questionRoutes(
  app: Hono,
  deps: { store: Store; events?: EventPublisher },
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
}
