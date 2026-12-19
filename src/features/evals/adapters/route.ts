// Scorecards over HTTP (ADR 0162 §2): one target's, or every agent's and team's.
import type { Hono } from "hono";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { parseSince, ScorecardsError, scorecardsView } from "../app/view.ts";
import { scorecardsInput } from "./scorecards.ts";

const STATUS = { not_found: 404, bad_request: 400 } as const;

export function evalsRoutes(app: Hono, deps: TaskServiceDeps): void {
  app.get("/api/evals/scorecards", (c) => {
    try {
      const target = c.req.query("target");
      const bucket = c.req.query("bucket");
      const since = parseSince(c.req.query("since"), deps.clock.now());
      return c.json(
        scorecardsView(scorecardsInput(deps.definitions, deps.store.evals), {
          ...(target && { target }),
          ...(bucket !== undefined && { bucket }),
          since,
        }),
      );
    } catch (e) {
      if (e instanceof ScorecardsError)
        return c.json({ error: e.message }, STATUS[e.code]);
      throw e;
    }
  });
}
