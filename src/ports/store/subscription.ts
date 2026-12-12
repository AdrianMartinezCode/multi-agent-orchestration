// What outside sessions follow, and how far each was told (ADR 0118).
import type { Caller } from "./task.ts";

/** An outside caller in one Claude session; `session` is "" without a session id. */
export type Subscriber = { caller: Caller; session: string };

export type SubscriptionLevel = "actionable" | "all";

export type Subscription = {
  /** `task:<id>`, `agent:<id>` or `thread:<id>`. */
  target: string;
  /** Which notices wake the session: only those needing it, or every one. */
  level: SubscriptionLevel;
  createdAt: string;
};

export type SubscriberState = {
  /** The `task_events` rowid notices were delivered up to. */
  taskCursor: number;
  /** Approval and question ids already told. */
  told: string[];
};

export interface SubscriptionStore {
  /**
   * Adds or updates a subscription. A new subscriber starts at `cursor`
   * (the store's latest task event), so it hears only what comes next.
   */
  subscribe(
    who: Subscriber,
    target: string,
    level: SubscriptionLevel,
    cursor: number,
  ): Subscription;
  /** Whether there was such a subscription. */
  unsubscribe(who: Subscriber, target: string): boolean;
  /** Oldest first. */
  list(who: Subscriber): Subscription[];
  /** null for a session that never subscribed. */
  state(who: Subscriber): SubscriberState | null;
  /** Records what was delivered. */
  advance(who: Subscriber, state: SubscriberState): void;
}
