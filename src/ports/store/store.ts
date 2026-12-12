// Durable store (ADR 0002, ADR 0010): the port. The SQLite implementation is
// `SqliteStore` in src/adapters/sqlite/sqlite-store.ts. Each sub-store interface and the
// data types it names sit in a file of this folder, one per entity.

import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type {
  AgentId,
  Envelope,
  GateDecision,
  MessageStatus,
  ToolCall,
} from "../../core/domain/types.ts";
import type { AgentActivity } from "./agent-activity.ts";
import type { ApprovalStore } from "./approval.ts";
import type { DbTable, TablePage } from "./browse.ts";
import type { ExternalStore } from "./external.ts";
import type { FeedbackStore } from "./feedback.ts";
import type {
  MetricsQuery,
  MetricsResult,
  MetricsTurnRow,
  MetricsTurnsQuery,
} from "./metrics.ts";
import type { PlanStore } from "./plan.ts";
import type { QuestionStore } from "./question.ts";
import type { ScheduleStore } from "./schedule.ts";
import type { Session } from "./session.ts";
import type { StepStore } from "./step.ts";
import type { SubscriptionStore } from "./subscription.ts";
import type { TaskStore } from "./task.ts";
import type { ThreadSummary, ThreadTurnMetrics } from "./thread.ts";

/** A message as stored, with its delivery state. */
export type StoredMessage = Envelope & {
  status: MessageStatus;
  attempts: number;
  lastError?: string;
  /** The error of each released attempt, oldest first (ADR 0113). */
  attemptErrors?: string[];
};

/** A queued or claimed message with when its state last changed (ADR 0117). */
export type ActiveMessage = StoredMessage & { updatedAt: string };

/** One gate decision, written by the loop for every action it checks. */
export type AuditEntry = {
  agent: AgentId | "human";
  action: string; // Action["kind"]
  args: Record<string, unknown>;
  decision: GateDecision;
  rule: string;
  messageId?: string; // the message whose turn produced this action
};

export type TurnRecord = {
  messageId: string;
  agent: AgentId;
  outputText: string;
  toolCalls: ToolCall[];
  /** What the turn used (ADR 0053). */
  metrics?: TurnMetrics;
};

export type LogRow =
  | { type: "message"; at: string; message: StoredMessage }
  | { type: "audit"; at: string; entry: AuditEntry }
  | { type: "turn"; at: string; turn: TurnRecord };

export interface Store {
  /** Approval requests and grants (ADR 0037). */
  readonly approvals: ApprovalStore;
  /** Questions agents ask the human (ADR 0055). */
  readonly questions: QuestionStore;
  /** Last firing per schedule (ADR 0038). */
  readonly schedules: ScheduleStore;
  /** Steps of committed turns (ADR 0045). */
  readonly steps: StepStore;
  /** Deliveries a message gets before it is failed. */
  readonly maxAttempts: number;
  /** Tasks and their stored event log (ADR 0064). */
  readonly tasks: TaskStore;
  /** Plans of adaptive workflow runs (ADR 0120). */
  readonly plans: PlanStore;
  /** Feedback on task results (ADR 0126). */
  readonly feedback: FeedbackStore;
  /** Outside callers and their token hashes (ADR 0066). */
  readonly externals: ExternalStore;
  /** What outside sessions follow (ADR 0118). */
  readonly subscriptions: SubscriptionStore;
  /** Row counts of the tables the database tab may read (ADR 0046). */
  tableCounts(): { name: DbTable; rows: number }[];
  /** One page of an allow-listed table, newest first (ADR 0046). */
  readTable(
    table: DbTable,
    opts: { before: number | null; limit: number },
  ): TablePage;
  /** Sessions, pending messages and recent turns of one agent (ADR 0045). */
  activity(agent: AgentId, turnLimit?: number): AgentActivity;
  /** Writes a new queued message and returns it with its id. Durable once this returns. */
  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope;
  /** Oldest queued message (optionally for one receiver) → claimed, attempts + 1. */
  /**
   * Claims the oldest queued message whose instance is free (ADR 0049): no
   * other message to the same agent is claimed, or, for an agent listed in
   * `instantiated`, none in the same thread.
   */
  claimNext(
    agent?: AgentId | null,
    opts?: {
      instantiated?: readonly AgentId[];
      /** Agent → max_concurrent_tasks; a task's first message waits at the limit (ADR 0067). */
      taskLimits?: Readonly<Record<AgentId, number>>;
    },
  ): Envelope | null;
  /** claimed → done. */
  complete(id: string): void;
  /** claimed → queued with the error recorded, so the message is redelivered. */
  release(id: string, error: string): void;
  /** claimed → queued and the attempt given back, as if it was never claimed. */
  unclaim(id: string): void;
  /** Any status → failed with the reason recorded. Never claimed again. */
  fail(id: string, reason: string): void;
  /** Every claimed message → queued. Call once on startup (single process, no leases yet). */
  recover(): number;
  /** Number of queued messages per receiver; receivers with none are absent. */
  queuedCounts(): Record<AgentId, number>;
  get(id: string): StoredMessage | null;
  /** Last `limit` messages in `thread` sent or received by `agent`, oldest first. */
  history(agent: AgentId, thread: string, limit: number): Envelope[];
  /** Number of committed turns triggered by messages in `thread`. */
  threadTurns(thread: string): number;
  /** Whether the thread holds a message from `source:*` (ADR 0039). */
  threadTainted(thread: string): boolean;
  /** Threads, most recently active first (ADR 0043). */
  threads(limit?: number): ThreadSummary[];
  /**
   * Marks the thread's queued and claimed messages failed with `reason`, in one
   * transaction; returns their ids (ADR 0058).
   */
  cancelThread(thread: string, reason: string): string[];
  /** The thread's committed turns with their metrics, oldest first (ADR 0057). */
  threadTurnMetrics(thread: string): ThreadTurnMetrics[];
  /** Turns, attempts, failures and cost rolled up by agent, thread, task or model. */
  metrics(query: MetricsQuery): MetricsResult;
  /** Per-turn rows for an agent or thread, newest first. */
  metricsTurns(query: MetricsTurnsQuery): { rows: MetricsTurnRow[] };
  /** Every message in a thread, oldest first. */
  threadMessages(thread: string): StoredMessage[];
  /** Queued or claimed messages last changed before `iso`, oldest first (ADR 0117). */
  activeBefore(iso: string): ActiveMessage[];
  audit(entry: AuditEntry): void;
  saveTurn(turn: TurnRecord): void;
  /** The Claude Code session id for an agent's thread, if one was saved. */
  getSession(agent: AgentId, thread: string): Session | null;
  saveSession(agent: AgentId, thread: string, session: Session): void;
  clearSession(agent: AgentId, thread: string): void;
  /** Messages, gate decisions and turns, oldest first (the last `limit` rows). */
  log(opts?: { thread?: string; limit?: number }): LogRow[];
  /** Runs `fn` in one transaction; everything in it commits or rolls back together. */
  transaction<T>(fn: () => T): T;
  close(): void;
}
