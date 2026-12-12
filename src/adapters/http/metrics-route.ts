import type { Hono } from "hono";
import type {
  MetricsBucket,
  MetricsBy,
  MetricsResult,
} from "../../ports/store/metrics.ts";
import type { Store } from "../../ports/store/store.ts";
import { loadAgents } from "../definitions/agents.ts";
import {
  METRICS_BUCKETS,
  METRICS_BY,
  parseScope,
  TooManyBuckets,
} from "../sqlite/queries/metrics-rollup.ts";

const RANGES: Record<string, number> = {
  "1h": 3_600_000,
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
};

const DEFAULT_TURNS = 50;
const MAX_TURNS = 500;

/**
 * `1h`, `24h`, `7d` or `30d` before `now`, or an ISO time as given; undefined
 * for no range, null for anything else.
 */
export function resolveSince(
  raw: string | undefined,
  now: number,
): string | undefined | null {
  if (raw === undefined || raw === "") return undefined;
  const span = RANGES[raw];
  if (span !== undefined) return new Date(now - span).toISOString();
  const at = /^\d{4}-\d\d-\d\d/.test(raw) ? Date.parse(raw) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/**
 * `GET /api/metrics?by=agent|thread|task|model&scope=&since=` answers
 * `{ summary, rows }` (redesign step 11, ADR 0115 addendum). By agent, each
 * row also names the agent's own `model:` as written (a chain stays a chain).
 */
export function metricsRoutes(
  app: Hono,
  deps: { store: Store; agentsDir: string; memoryRoot?: string },
): void {
  app.get("/api/metrics", (c) => {
    const by = c.req.query("by") ?? "agent";
    if (!METRICS_BY.includes(by as MetricsBy)) {
      return c.json(
        { error: `by must be one of ${METRICS_BY.join(", ")}` },
        400,
      );
    }
    const scope = c.req.query("scope");
    if (parseScope(scope) === null) {
      return c.json(
        { error: "scope must be all, thread:<id>, agent:<id> or task:<id>" },
        400,
      );
    }
    const since = resolveSince(c.req.query("since"), Date.now());
    if (since === null) {
      return c.json(
        { error: "since must be 1h, 24h, 7d, 30d or an ISO time" },
        400,
      );
    }
    const bucket = c.req.query("bucket");
    if (bucket !== undefined && !METRICS_BUCKETS.includes(bucket as never)) {
      return c.json(
        { error: `bucket must be one of ${METRICS_BUCKETS.join(", ")}` },
        400,
      );
    }
    let result: MetricsResult;
    try {
      result = deps.store.metrics({
        by: by as MetricsBy,
        ...(scope !== undefined && { scope }),
        ...(since !== undefined && { since }),
        ...(bucket !== undefined && { bucket: bucket as MetricsBucket }),
      });
    } catch (err) {
      if (err instanceof TooManyBuckets) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
    if (by === "agent") {
      const configured = new Map<string, string>();
      for (const agent of loadAgents(deps.agentsDir, deps.memoryRoot)) {
        try {
          const { model } = agent.load();
          if (model) configured.set(agent.id, model);
        } catch {
          // One broken agent.md must not hide the others.
        }
      }
      for (const row of result.rows) {
        const model = configured.get(row.key);
        if (model !== undefined) row.configured = model;
      }
    }
    return c.json(result);
  });

  app.get("/api/metrics/turns", (c) => {
    const limitRaw = c.req.query("limit");
    const limit = limitRaw === undefined ? DEFAULT_TURNS : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TURNS) {
      return c.json(
        { error: `limit must be a whole number from 1 to ${MAX_TURNS}` },
        400,
      );
    }
    const since = resolveSince(c.req.query("since"), Date.now());
    if (since === null) {
      return c.json(
        { error: "since must be 1h, 24h, 7d, 30d or an ISO time" },
        400,
      );
    }
    const agent = c.req.query("agent");
    const thread = c.req.query("thread");
    return c.json(
      deps.store.metricsTurns({
        limit,
        ...(agent && { agent }),
        ...(thread && { thread }),
        ...(since !== undefined && { since }),
      }),
    );
  });
}
