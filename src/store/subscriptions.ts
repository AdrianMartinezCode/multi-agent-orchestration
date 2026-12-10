// What outside sessions follow, and how far each was told (ADR 0118).
import type Database from "better-sqlite3";
import { now } from "./rows.ts";
import type { Caller } from "./tasks.ts";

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

type Row = { target: string; level: SubscriptionLevel; created_at: string };

export class SqliteSubscriptions implements SubscriptionStore {
  constructor(private readonly db: Database.Database) {}

  subscribe(
    who: Subscriber,
    target: string,
    level: SubscriptionLevel,
    cursor: number,
  ): Subscription {
    const at = now();
    this.db
      .prepare(
        `INSERT INTO subscribers (caller, session, task_cursor, created_at)
         VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      )
      .run(who.caller, who.session, cursor, at);
    this.db
      .prepare(
        `INSERT INTO subscriptions (caller, session, target, level, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (caller, session, target) DO UPDATE SET level = excluded.level`,
      )
      .run(who.caller, who.session, target, level, at);
    return this.list(who).find((s) => s.target === target) as Subscription;
  }

  unsubscribe(who: Subscriber, target: string): boolean {
    return (
      this.db
        .prepare(
          "DELETE FROM subscriptions WHERE caller = ? AND session = ? AND target = ?",
        )
        .run(who.caller, who.session, target).changes > 0
    );
  }

  list(who: Subscriber): Subscription[] {
    return (
      this.db
        .prepare(
          "SELECT target, level, created_at FROM subscriptions WHERE caller = ? AND session = ? ORDER BY created_at, rowid",
        )
        .all(who.caller, who.session) as Row[]
    ).map((r) => ({
      target: r.target,
      level: r.level,
      createdAt: r.created_at,
    }));
  }

  state(who: Subscriber): SubscriberState | null {
    const row = this.db
      .prepare(
        "SELECT task_cursor, told_json FROM subscribers WHERE caller = ? AND session = ?",
      )
      .get(who.caller, who.session) as
      | { task_cursor: number; told_json: string }
      | undefined;
    if (!row) return null;
    return {
      taskCursor: row.task_cursor,
      told: JSON.parse(row.told_json) as string[],
    };
  }

  advance(who: Subscriber, state: SubscriberState): void {
    this.db
      .prepare(
        "UPDATE subscribers SET task_cursor = ?, told_json = ? WHERE caller = ? AND session = ?",
      )
      .run(
        state.taskCursor,
        JSON.stringify(state.told),
        who.caller,
        who.session,
      );
  }
}
