// The rows a metrics roll-up reads: committed turns with their chain attempts,
// dead deliveries, and tasks (redesign step 11, ADR 0115 addendum).
import type Database from "better-sqlite3";
import type { TurnMetrics } from "../../../core/domain/metrics.ts";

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

/** One committed turn, with the model calls the chain made for it. */
export type TurnFact = {
  /** The message the turn answered. */
  message: string;
  agent: string;
  thread: string;
  at: string;
  metrics?: TurnMetrics;
  /** Chain candidates tried or skipped, or 1 for a call with no chain. */
  attempts: number;
  /** Candidates after the first that answered. */
  fallbacks: number;
  /** The error of an earlier try of the message, which then went through. */
  error?: string;
};

/** A message that died after at least one try; it never committed a turn. */
export type FailFact = {
  message: string;
  agent: string;
  thread: string;
  at: string;
  /** Tries it got (`messages.attempts`). */
  attempts: number;
  error?: string;
};

export type TaskFact = {
  id: string;
  agent: string;
  thread: string;
  budgetUsd: number | null;
  costUsd: number;
  /** Updated at or after `since`: its cost and budget count in the range. */
  inRange: boolean;
};

export type Facts = { turns: TurnFact[]; fails: FailFact[]; tasks: TaskFact[] };

// Per message: model calls, each worth its chain's candidates (one with none),
// and the candidates after the first that answered.
const STEPS = `
  SELECT message_id,
         sum(max(coalesce(json_array_length(data_json, '$.attempts'), 0), 1)) AS attempts,
         sum((SELECT count(*) FROM json_each(data_json, '$.attempts') a
              WHERE a.key > 0 AND json_extract(a.value, '$.outcome') = 'ok')) AS fallbacks
  FROM turn_steps WHERE kind = 'model_call' GROUP BY message_id`;

export function readFacts(
  db: Database.Database,
  scope: MetricsScope,
  since: string | undefined,
): Facts {
  let thread: string | null = scope.kind === "thread" ? scope.id : null;
  const agent = scope.kind === "agent" ? scope.id : null;
  const task = scope.kind === "task" ? scope.id : null;
  if (task !== null) {
    const own = db.prepare("SELECT thread FROM tasks WHERE id = ?").get(task) as
      | { thread: string }
      | undefined;
    if (!own) return { turns: [], fails: [], tasks: [] };
    thread = own.thread;
  }
  const p = { thread, agent, task, since: since ?? null };

  const turns = (
    db
      .prepare(
        `SELECT t.message_id AS message, t.agent, m.thread, t.created_at AS at,
                t.metrics_json, m.last_error AS error,
                coalesce(s.attempts, 0) AS attempts, coalesce(s.fallbacks, 0) AS fallbacks
         FROM turns t
         JOIN messages m ON m.id = t.message_id
         LEFT JOIN (${STEPS}) s ON s.message_id = t.message_id
         WHERE (@since IS NULL OR t.created_at >= @since)
           AND (@thread IS NULL OR m.thread = @thread)
           AND (@agent IS NULL OR t.agent = @agent)
         ORDER BY t.created_at, m.seq`,
      )
      .all(p) as (Omit<TurnFact, "metrics" | "error"> & {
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
        `SELECT id AS message, to_agent AS agent, thread, updated_at AS at, attempts, last_error AS error
         FROM messages
         WHERE status = 'failed' AND attempts > 0
           AND to_agent <> 'human' AND to_agent NOT LIKE 'external:%'
           AND (@since IS NULL OR updated_at >= @since)
           AND (@thread IS NULL OR thread = @thread)
           AND (@agent IS NULL OR to_agent = @agent)
         ORDER BY updated_at, seq`,
      )
      .all(p) as (Omit<FailFact, "error"> & { error: string | null })[]
  ).map(({ error, ...f }) => ({ ...f, ...(error && { error }) }));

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
