// Durable store (ADR 0002, ADR 0010): the ports. The SQLite implementation is
// `SqliteStore` in src/adapters/sqlite/sqlite-store.ts, one object built in
// `main/` that implements every port below. Each repository and query port, and
// the data types it names, sit in a file of this folder, one per entity.
//
// Code takes only what it uses: a role interface for the flat methods
// (`MessageQueue`, `SessionRepo`, `AuditLog`, `TurnRepo`, `Transactional`, the
// query ports) and `Pick<Repositories, "tasks" | ...>` for the entity
// repositories. `Store` is all of them, for the composition root and tests.

import type { AgentDetailsQueries } from "./agent-activity.ts";
import type { ApprovalStore } from "./approval.ts";
import type { AuditLog } from "./audit.ts";
import type { DbBrowser } from "./browse.ts";
import type { ExternalStore } from "./external.ts";
import type { GateQueries } from "./gate.ts";
import type { LogQueries } from "./log.ts";
import type { MetricsQueries } from "./metrics.ts";
import type { QuestionStore } from "./question.ts";
import type { MessageQueue } from "./queue.ts";
import type { ScheduleStore } from "./schedule.ts";
import type { SessionRepo } from "./session.ts";
import type { GateTraceSettings, GateTraces } from "./settings.ts";
import type { StepStore } from "./step.ts";
import type { SubscriptionStore } from "./subscription.ts";
import type { TaskStore } from "./task.ts";
import type { ThreadQueries } from "./thread.ts";
import type { TurnRepo } from "./turn.ts";

/** Runs several writes as one: they commit or roll back together. */
export interface Transactional {
  /** Runs `fn` in one transaction; everything in it commits or rolls back together. */
  transaction<T>(fn: () => T): T;
}

/** The entity repositories, by the name a caller reads them under. */
export interface Repositories {
  /** Approval requests and grants (ADR 0037). */
  readonly approvals: ApprovalStore;
  /** Questions agents ask the human (ADR 0055). */
  readonly questions: QuestionStore;
  /** Last firing per schedule (ADR 0038). */
  readonly schedules: ScheduleStore;
  /** Steps of committed turns (ADR 0045). */
  readonly steps: StepStore;
  /** Tasks and their stored event log (ADR 0064). */
  readonly tasks: TaskStore;
  /** Outside callers and their token hashes (ADR 0066). */
  readonly externals: ExternalStore;
  /** What outside sessions follow (ADR 0118). */
  readonly subscriptions: SubscriptionStore;
  /** Which decisions keep a trace (ADR 0153). */
  readonly traceSettings: GateTraceSettings;
  /** The kept traces (ADR 0153). */
  readonly gateTraces: GateTraces;
}

/**
 * The repositories features own (ADR 0142). Core names none of them: each
 * feature adds its own in its `ports/` folder by declaration merging, and
 * builds it through the `stores` slot of its registry entry. Code that needs
 * one takes the feature's own type (`PlanRepos`, `FeedbackRepos`).
 */
// biome-ignore lint/suspicious/noEmptyInterface: open for features to merge into
export interface FeatureRepositories {}

/** Every port at once. Only `main/`, the SQLite adapter, scripts and tests name it. */
export interface Store
  extends MessageQueue,
    SessionRepo,
    AuditLog,
    TurnRepo,
    Transactional,
    ThreadQueries,
    MetricsQueries,
    AgentDetailsQueries,
    DbBrowser,
    LogQueries,
    GateQueries,
    Repositories,
    FeatureRepositories {
  close(): void;
}
