// What a thread's list row shows beyond its messages: cost, budget, who is
// working, what waits on the human and whether it failed (ui redesign, step 3).
import type Database from "better-sqlite3";

export type ThreadStats = {
  /** Turn costs, or the thread's task cost when that is larger; omitted at 0. */
  costUsd?: number;
  /** Sum of the budgets of the thread's tasks; omitted when none has one. */
  budgetUsd?: number;
  /** Agents with a queued or running message, in message order. */
  activeAgents: string[];
  /** The agent of the newest committed turn. */
  lastAgent?: string;
  /** Pending questions and approvals. */
  needsYou: number;
  /** A message is dead and nothing later to that agent finished, or the task failed. */
  failed: boolean;
};

const marks = (ids: readonly string[]) => ids.map(() => "?").join(", ");

/**
 * What a thread cost: its turns' sum or its tasks' sum, whichever is larger,
 * never both (ADR 0115). Metrics uses it too, so the two screens agree.
 */
export const combinedCost = (turnCost: number, taskCost: number): number =>
  Math.max(turnCost, taskCost);

function turnRows(db: Database.Database, ids: readonly string[]) {
  return db
    .prepare(
      `SELECT m.thread, t.agent, t.metrics_json FROM turns t
       JOIN messages m ON m.id = t.message_id
       WHERE m.thread IN (${marks(ids)})
       ORDER BY t.created_at, m.seq`,
    )
    .all(...ids) as {
    thread: string;
    agent: string;
    metrics_json: string | null;
  }[];
}

/** Stats for each thread id; every id gets an entry. */
export function threadStats(
  db: Database.Database,
  ids: readonly string[],
): Map<string, ThreadStats> {
  const out = new Map<string, ThreadStats>();
  if (ids.length === 0) return out;
  const stats = new Map<
    string,
    ThreadStats & { turnCost: number; taskCost: number }
  >();
  for (const id of ids) {
    stats.set(id, {
      activeAgents: [],
      needsYou: 0,
      failed: false,
      turnCost: 0,
      taskCost: 0,
    });
  }
  const at = (thread: string) => stats.get(thread);

  for (const r of turnRows(db, ids)) {
    const s = at(r.thread);
    if (!s) continue;
    s.lastAgent = r.agent;
    if (r.metrics_json) {
      const cost = (JSON.parse(r.metrics_json) as { costUsd?: number }).costUsd;
      if (typeof cost === "number") s.turnCost += cost;
    }
  }

  const tasks = db
    .prepare(
      `SELECT thread, state, cost_usd, budget_usd FROM tasks
       WHERE thread IN (${marks(ids)})`,
    )
    .all(...ids) as {
    thread: string;
    state: string;
    cost_usd: number;
    budget_usd: number | null;
  }[];
  for (const k of tasks) {
    const s = at(k.thread);
    if (!s) continue;
    s.taskCost += k.cost_usd;
    if (k.budget_usd !== null) s.budgetUsd = (s.budgetUsd ?? 0) + k.budget_usd;
    if (k.state === "failed") s.failed = true;
  }

  const active = db
    .prepare(
      `SELECT thread, to_agent FROM messages
       WHERE thread IN (${marks(ids)}) AND status IN ('queued', 'claimed')
         AND to_agent <> 'human' AND to_agent NOT LIKE 'external:%'
       ORDER BY seq`,
    )
    .all(...ids) as { thread: string; to_agent: string }[];
  for (const r of active) {
    const s = at(r.thread);
    if (s && !s.activeAgents.includes(r.to_agent)) {
      s.activeAgents.push(r.to_agent);
    }
  }

  const waiting = db
    .prepare(
      `SELECT thread, count(*) AS n FROM (
         SELECT thread FROM questions WHERE status = 'pending'
         UNION ALL
         SELECT thread FROM approvals WHERE status = 'pending'
       ) WHERE thread IN (${marks(ids)}) GROUP BY thread`,
    )
    .all(...ids) as { thread: string; n: number }[];
  for (const r of waiting) {
    const s = at(r.thread);
    if (s) s.needsYou = r.n;
  }

  const dead = db
    .prepare(
      `SELECT DISTINCT d.thread FROM messages d
       WHERE d.thread IN (${marks(ids)}) AND d.status = 'failed'
         AND NOT EXISTS (
           SELECT 1 FROM messages later
           WHERE later.thread = d.thread AND later.to_agent = d.to_agent
             AND later.status = 'done' AND later.seq > d.seq)`,
    )
    .all(...ids) as { thread: string }[];
  for (const r of dead) {
    const s = at(r.thread);
    if (s) s.failed = true;
  }

  for (const [id, s] of stats) {
    const { turnCost, taskCost, ...rest } = s;
    const cost = combinedCost(turnCost, taskCost);
    out.set(id, { ...rest, ...(cost > 0 && { costUsd: cost }) });
  }
  return out;
}
