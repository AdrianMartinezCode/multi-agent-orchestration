// The rows a metrics roll-up reads: committed turns with their chain attempts,
// dead deliveries, and tasks (redesign step 11, ADR 0115 addendum).
import type Database from "better-sqlite3";
import type { TurnMetrics } from "../../../core/domain/metrics.ts";
import type {
  Facts,
  FailFact,
  TaskFact,
  TurnFact,
} from "../../../ports/store/metrics-facts.ts";

/** What a roll-up covers: everything, or one thread, agent or task. */
export type MetricsScope =
  | { kind: "all" }
  | { kind: "thread" | "agent" | "task"; id: string };

/** `all`, `thread:<id>`, `agent:<id>` or `task:<id>`; null for anything else. */
export function parseScope(raw: string | undefined): MetricsScope | null {
  if (raw === undefined || raw === "all") return { kind: "all" };
  const colon = raw.indexOf(":");
  const kind = raw.slice(0, colon);
  const id = raw.slice(colon + 1);
  if (colon < 0 || id === "") return null;
  if (kind === "thread" || kind === "agent" || kind === "task") {
    return { kind, id };
  }
  return null;
}

// Per picked turn: model calls, each worth its chain's candidates (one with
// none), and the candidates after the first that answered. CROSS JOIN reads the
// steps of the picked turns only, not every step ever stored. MATERIALIZED turns
// each step into two numbers first, so grouping does not sort the JSON.
const CALLS = `
  calls AS MATERIALIZED (
    SELECT s.message_id,
           max(coalesce(json_array_length(s.data_json, '$.attempts'), 0), 1) AS attempts,
           (SELECT count(*) FROM json_each(s.data_json, '$.attempts') a
            WHERE a.key > 0 AND json_extract(a.value, '$.outcome') = 'ok') AS fallbacks
    FROM picked p CROSS JOIN turn_steps s ON s.message_id = p.message
    WHERE s.kind = 'model_call'
  )`;
const STEPS = `
  SELECT message_id, sum(attempts) AS attempts, sum(fallbacks) AS fallbacks
  FROM calls GROUP BY message_id`;

/** The turns in range; each filter is there only when given, so its index can be used. */
function turnsSql(
  by: { thread: boolean; agent: boolean; since: boolean },
  limited: boolean,
): string {
  const where = [
    by.since && "t.created_at >= @since",
    by.thread && "m.thread = @thread",
    by.agent && "t.agent = @agent",
  ].filter(Boolean);
  return `
    WITH picked AS MATERIALIZED (
      SELECT t.message_id AS message, t.agent, m.thread, t.created_at AS at,
             t.metrics_json, m.last_error AS error, m.seq
      FROM ${
        by.thread
          ? "messages m CROSS JOIN turns t ON t.message_id = m.id"
          : "turns t CROSS JOIN messages m ON m.id = t.message_id"
      }
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ${limited ? "ORDER BY t.created_at DESC, m.seq LIMIT @limit" : ""}
    ), ${CALLS}
    SELECT k.message, k.agent, k.thread, k.at, k.metrics_json, k.error,
           coalesce(c.attempts, 0) AS attempts, coalesce(c.fallbacks, 0) AS fallbacks
    FROM picked k LEFT JOIN (${STEPS}) c ON c.message_id = k.message
    ORDER BY k.at, k.seq`;
}

/**
 * The facts of `scope` since a time. With `newest`, only its `limit` latest
 * turns and `limit` latest failures (of one thread when it names one), and no
 * tasks: what a list of the newest turns needs.
 */
export function readFacts(
  db: Database.Database,
  scope: MetricsScope,
  since: string | undefined,
  newest?: { limit: number; thread?: string },
): Facts {
  let thread: string | null =
    scope.kind === "thread" ? scope.id : (newest?.thread ?? null);
  const agent = scope.kind === "agent" ? scope.id : null;
  const task = scope.kind === "task" ? scope.id : null;
  if (task !== null) {
    const own = db.prepare("SELECT thread FROM tasks WHERE id = ?").get(task) as
      | { thread: string }
      | undefined;
    if (!own) return { turns: [], fails: [], tasks: [] };
    thread = own.thread;
  }
  // SQLite reads a negative limit as none.
  const limit = newest?.limit ?? -1;
  const p = { thread, agent, task, since: since ?? null, limit };

  const by = {
    thread: thread !== null,
    agent: agent !== null,
    since: since !== undefined,
  };
  const turns = (
    db.prepare(turnsSql(by, newest !== undefined)).all(p) as (Omit<
      TurnFact,
      "metrics" | "error"
    > & {
      metrics_json: string | null;
      error: string | null;
    })[]
  ).map(({ metrics_json, error, ...t }) => ({
    ...t,
    ...(error && { error }),
    ...(metrics_json && { metrics: JSON.parse(metrics_json) as TurnMetrics }),
  }));

  // A cancelled message that never ran has no try; it is not a failed turn.
  const fails = (
    db
      .prepare(
        `SELECT message, agent, thread, at, attempts, error FROM (
           SELECT id AS message, to_agent AS agent, thread, updated_at AS at, attempts,
                  last_error AS error, seq
           FROM messages
           WHERE status = 'failed' AND attempts > 0
             AND to_agent <> 'human' AND to_agent NOT LIKE 'external:%'
             AND (@since IS NULL OR updated_at >= @since)
             AND (@thread IS NULL OR thread = @thread)
             AND (@agent IS NULL OR to_agent = @agent)
           ORDER BY updated_at DESC, seq LIMIT @limit
         ) ORDER BY at, seq`,
      )
      .all(p) as (Omit<FailFact, "error"> & { error: string | null })[]
  ).map(({ error, ...f }) => ({ ...f, ...(error && { error }) }));

  if (newest) return { turns, fails, tasks: [] };
  const tasks = (
    db
      .prepare(
        `SELECT id, agent, thread, budget_usd AS budgetUsd, cost_usd AS costUsd,
                (@since IS NULL OR updated_at >= @since) AS inRange
         FROM tasks
         WHERE (@thread IS NULL OR thread = @thread)
           AND (@agent IS NULL OR agent = @agent)
           AND (@task IS NULL OR id = @task)`,
      )
      .all(p) as (Omit<TaskFact, "inRange"> & { inRange: number })[]
  ).map((k) => ({ ...k, inRange: k.inRange === 1 }));

  return { turns, fails, tasks };
}
