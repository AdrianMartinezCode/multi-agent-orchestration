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
import { openReport, parseReport, reportView } from "../app/reports.ts";
import { runsReader } from "../app/service.ts";
import {
  parseSince,
  ScorecardsError,
  scorecardsView,
  scorecardTargets,
} from "../app/view.ts";
import type { ReportStatus } from "../ports/store.ts";
import { gitVersionsFor } from "./git-versions.ts";
import { labelDeps } from "./label-deps.ts";
import { reportDepsFor } from "./reports.ts";
import { scorecardsInput } from "./scorecards.ts";

const STATUS = { not_found: 404, bad_request: 400 } as const;

const REPORT_STATUSES = ["open", "investigating", "closed"] as const;

/** How many reports the inbox lists unless asked for fewer or more. */
const REPORTS_LIMIT = 50;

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

  // The reports inbox (ADR 0173): read from the store, newest first.
  app.get("/api/evals/reports", (c) => {
    const target = c.req.query("target");
    const status = c.req.query("status");
    if (
      status !== undefined &&
      !(REPORT_STATUSES as readonly string[]).includes(status)
    ) {
      return c.json(
        { error: `status must be one of ${REPORT_STATUSES.join(", ")}` },
        400,
      );
    }
    const raw = c.req.query("limit");
    const limit = raw === undefined ? REPORTS_LIMIT : Number(raw);
    if (raw?.trim() === "" || !Number.isInteger(limit) || limit < 1) {
      return c.json({ error: "limit must be a whole number above 0" }, 400);
    }
    const reports = deps.store.evals.reports({
      ...(target && { target }),
      ...(status !== undefined && { status: status as ReportStatus }),
      limit,
    });
    return c.json({ reports: reports.map(reportView) });
  });

  app.get("/api/evals/reports/:id", (c) => {
    const report = deps.store.evals.getReport(c.req.param("id"));
    return report
      ? c.json(reportView(report))
      : c.json({ error: "no such report" }, 404);
  });

  // A person opens a report; the investigation, when one is due, is a task a
  // running server carries out.
  app.post("/api/evals/reports", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "body must be JSON" }, 400);
    }
    const args = (
      typeof body === "object" && body !== null ? body : {}
    ) as Record<string, unknown>;
    const parsed = parseReport(args);
    if ("error" in parsed) return c.json({ error: parsed.error }, 400);
    const made = openReport(reportDepsFor(deps), {
      ...parsed.action,
      reporter: "human",
    });
    if ("error" in made) return c.json({ error: made.error }, 400);
    return c.json({
      report: reportView(made.report),
      outcome: made.outcome,
      ...(made.startError !== undefined && {
        warning: `recorded, but its investigation did not start: ${made.startError}`,
      }),
    });
  });
}
