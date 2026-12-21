// Scorecards over HTTP (ADR 0162 §2): one target's, or every agent's and team's.
import type { Hono } from "hono";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import {
  calibrationRows,
  LabelError,
  labelCount,
  labelQueue,
  recordLabel,
} from "../app/labels.ts";
import { runsReader } from "../app/service.ts";
import {
  parseSince,
  ScorecardsError,
  scorecardsView,
  scorecardTargets,
} from "../app/view.ts";
import { gitVersionsFor } from "./git-versions.ts";
import { labelDeps } from "./label-deps.ts";
import { scorecardsInput } from "./scorecards.ts";

const STATUS = { not_found: 404, bad_request: 400 } as const;

export function evalsRoutes(app: Hono, deps: TaskServiceDeps): void {
  // The git history of each target's folder is read first, with async `git log`
  // calls, so the server answers other requests meanwhile (ADR 0171).
  app.get("/api/evals/scorecards", async (c) => {
    try {
      const target = c.req.query("target");
      const bucket = c.req.query("bucket");
      const since = parseSince(c.req.query("since"), deps.clock.now());
      const query = {
        ...(target && { target }),
        ...(bucket !== undefined && { bucket }),
        since,
      };
      const input = scorecardsInput(deps.definitions, deps.store.evals);
      const versions = await gitVersionsFor(
        scorecardTargets(input, query).map((t) => t.dir),
        since ?? undefined,
      );
      return c.json(scorecardsView({ ...input, versions }, query));
    } catch (e) {
      if (e instanceof ScorecardsError)
        return c.json({ error: e.message }, STATUS[e.code]);
      throw e;
    }
  });

  // The human's label of a judged task: it joins the calibration of its judge.
  app.post("/api/evals/labels", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "body must be JSON" }, 400);
    }
    const o = (typeof body === "object" && body !== null ? body : {}) as Record<
      string,
      unknown
    >;
    for (const field of ["task_id", "rubric"] as const) {
      if (typeof o[field] !== "string" || o[field] === "") {
        return c.json({ error: `${field} is required` }, 400);
      }
    }
    try {
      return c.json(
        recordLabel(labelDeps(deps), {
          taskId: o.task_id as string,
          rubric: o.rubric as string,
          verdict: o.verdict as "pass" | "fail",
          by: "human",
        }),
      );
    } catch (e) {
      if (e instanceof LabelError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  app.get("/api/evals/labels/queue", (c) => {
    const raw = c.req.query("limit");
    const limit = raw === undefined ? undefined : Number(raw);
    if (
      limit !== undefined &&
      (raw?.trim() === "" || !Number.isInteger(limit) || limit < 1)
    ) {
      return c.json({ error: "limit must be a whole number above 0" }, 400);
    }
    return c.json(labelQueue(labelDeps(deps), limit));
  });

  // The nav's "N to label": the queue's length without building its items.
  app.get("/api/evals/labels/count", (c) =>
    c.json({ total: labelCount(labelDeps(deps)) }),
  );

  app.get("/api/evals/calibration", (c) =>
    c.json(calibrationRows(labelDeps(deps), c.req.query("rubric"))),
  );

  // Runs are read from the store only; starting one is the CLI's and agentbus's.
  app.get("/api/evals/runs", (c) =>
    c.json({
      runs: runsReader(deps.store.evals).listRuns(c.req.query("target")),
    }),
  );

  app.get("/api/evals/runs/:id", (c) => {
    const view = runsReader(deps.store.evals).getRun(c.req.param("id"));
    return view ? c.json(view) : c.json({ error: "no such run" }, 404);
  });
}
