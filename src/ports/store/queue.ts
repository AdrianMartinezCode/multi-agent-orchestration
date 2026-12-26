// The message queue (ADR 0002, ADR 0010): what moves agents' messages from
// `enqueue` to done, failed or cancelled.

import type {
  AgentId,
  Envelope,
  MessageStatus,
} from "../../core/domain/types.ts";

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

export interface MessageQueue {
  /** Deliveries a message gets before it is failed. */
  readonly maxAttempts: number;
  /** Writes a new queued message and returns it with its id. Durable once this returns. */
  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope;
  /**
   * Claims the oldest queued message whose instance is free (ADR 0049): no
   * other message to the same agent is claimed, or, for an agent listed in
   * `instantiated`, none in the same thread. Oldest queued message (optionally
   * for one receiver) → claimed, attempts + 1.
   */
  claimNext(
    agent?: AgentId | null,
    opts?: {
      instantiated?: readonly AgentId[];
      /** Agent → max_concurrent_tasks; a task's first message waits at the limit (ADR 0067). */
      taskLimits?: Readonly<Record<AgentId, number>>;
      /** Agents whose messages stay queued. */
      except?: readonly AgentId[];
    },
  ): Envelope | null;
  /**
   * Queued messages that used every attempt, oldest first: the next `claimNext`
   * fails them, so their tasks are settled before it.
   */
  exhausted(): StoredMessage[];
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
  /** Queued or claimed messages last changed before `iso`, oldest first (ADR 0117). */
  activeBefore(iso: string): ActiveMessage[];
  /**
   * Marks the thread's queued and claimed messages failed with `reason`, in one
   * transaction; returns their ids (ADR 0058). With `to`, only those addressed
   * to that agent (ADR 0146).
   */
  cancelThread(thread: string, reason: string, to?: AgentId): string[];
}
