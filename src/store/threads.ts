import type Database from "better-sqlite3";
import {
  runWorkflowName,
  workflowRequest,
} from "../core/domain/workflows/title.ts";
import type { TurnMetrics } from "../metrics.ts";
import { type ThreadStats, threadStats } from "./thread-stats.ts";

/** True when the thread holds a message from an outside source (ADR 0039). */
export function threadTainted(db: Database.Database, thread: string): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM messages WHERE thread = ? AND from_agent LIKE 'source:%' LIMIT 1",
      )
      .get(thread) !== undefined
  );
}

/** Committed turns whose trigger message is in `thread` (ADR 0035). */
export function threadTurns(db: Database.Database, thread: string): number {
  const row = db
    .prepare(
      `SELECT count(*) AS n FROM turns t
       JOIN messages m ON m.id = t.message_id
       WHERE m.thread = ?`,
    )
    .get(thread) as { n: number };
  return row.n;
}

/** One thread in `GET /api/threads`. */
export type ThreadSummary = {
  id: string;
  /** Sender of the first message: `human` or `source:<name>`. */
  root: string;
  /** First line of the first message. */
  title: string;
  messages: number;
  lastAt: string;
  /** Messages still queued or running: what Stop would cancel (ADR 0058). */
  active: number;
  /** The workflow of the thread's newest workflow task, and its step; added by the route (ADR 0115). */
  workflow?: string;
  step?: string;
} & ThreadStats;

const TASK_HEADER = /^Task t_\w+ from \S+:\n\n/;

/** Threads, most recently active first. */
export function listThreads(
  db: Database.Database,
  limit = 100,
): ThreadSummary[] {
  const rows = db
    .prepare(
      `SELECT m.thread AS id, f.from_agent AS root, f.body AS body,
              k.input AS taskInput,
              count(*) AS messages, max(m.created_at) AS lastAt,
              sum(m.status IN ('queued', 'claimed')) AS active
       FROM messages m
       JOIN messages f ON f.seq = (SELECT min(seq) FROM messages WHERE thread = m.thread)
       LEFT JOIN tasks k ON k.thread = m.thread
       GROUP BY m.thread
       ORDER BY max(m.seq) DESC
       LIMIT ?`,
    )
    .all(limit) as (Omit<ThreadSummary, "title" | keyof ThreadStats> & {
    body: string;
    taskInput: string | null;
  })[];
  const stats = threadStats(
    db,
    rows.map((r) => r.id),
  );
  return rows.map(({ body, taskInput, ...t }) => ({
    ...t,
    ...(stats.get(t.id) as ThreadStats),
    // A task's thread is titled by what was asked (the task's input), never by
    // its "Task <id> from" header, its Workspace line or an answer sent into
    // it (ADR 0065). Other threads take their first message.
    // A workflow run is titled by its request, not by its `Workflow:` header
    // (every run of a workflow would read alike).
    title:
      taskInput !== null && runWorkflowName(taskInput) !== undefined
        ? workflowRequest(taskInput)
        : ((taskInput ?? body.replace(TASK_HEADER, ""))
            .trimStart()
            .split("\n", 1)[0] ?? ""),
  }));
}

/** One committed turn in a thread with its metrics, oldest first (ADR 0057). */
export type ThreadTurnMetrics = {
  agent: string;
  at: string;
  metrics?: TurnMetrics;
};

export function threadTurnMetrics(
  db: Database.Database,
  thread: string,
): ThreadTurnMetrics[] {
  const rows = db
    .prepare(
      `SELECT t.agent, t.created_at AS at, t.metrics_json
       FROM turns t JOIN messages m ON m.id = t.message_id
       WHERE m.thread = ? ORDER BY t.created_at, m.seq`,
    )
    .all(thread) as {
    agent: string;
    at: string;
    metrics_json: string | null;
  }[];
  return rows.map((r) => ({
    agent: r.agent,
    at: r.at,
    ...(r.metrics_json && {
      metrics: JSON.parse(r.metrics_json) as TurnMetrics,
    }),
  }));
}
