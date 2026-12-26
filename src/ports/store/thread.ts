import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type { StoredMessage } from "./queue.ts";

// What a thread's list row shows beyond its messages: cost, budget, who is
// working, what waits on the human and whether it failed (ui redesign, step 3).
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

/** One thread in `GET /api/threads`. */
export type ThreadSummary = {
  id: string;
  /** Sender of the first message: `human`, `source:<name>` or `schedule:<name>`. */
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

/** One committed turn in a thread with its metrics, oldest first (ADR 0057). */
export type ThreadTurnMetrics = {
  agent: string;
  at: string;
  metrics?: TurnMetrics;
};

export interface ThreadQueries {
  /** Number of committed turns triggered by messages in `thread`. */
  threadTurns(thread: string): number;
  /** Whether the thread holds a message from `source:*` (ADR 0039). */
  threadTainted(thread: string): boolean;
  /** Threads, most recently active first (ADR 0043). */
  threads(limit?: number): ThreadSummary[];
  /** The thread's committed turns with their metrics, oldest first (ADR 0057). */
  threadTurnMetrics(thread: string): ThreadTurnMetrics[];
  /** Every message in a thread, oldest first. */
  threadMessages(thread: string): StoredMessage[];
}
