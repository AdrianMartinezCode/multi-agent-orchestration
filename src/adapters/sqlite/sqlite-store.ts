import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { TurnStep } from "../../core/domain/steps.ts";
import type {
  AgentId,
  Envelope,
  MessageStatus,
} from "../../core/domain/types.ts";
import { adapterRegistry } from "../../features/adapter-registry.ts";
import type { AgentActivity } from "../../ports/store/agent-activity.ts";
import type { ApprovalStore } from "../../ports/store/approval.ts";
import type { AuditEntry } from "../../ports/store/audit.ts";
import type { DbTable, TablePage } from "../../ports/store/browse.ts";
import type { ExternalStore } from "../../ports/store/external.ts";
import type { GateDecisionFilter } from "../../ports/store/gate.ts";
import type { LogRow } from "../../ports/store/log.ts";
import type {
  MetricsQuery,
  MetricsResult,
  MetricsTurnRow,
  MetricsTurnsQuery,
} from "../../ports/store/metrics.ts";
import type { QuestionStore } from "../../ports/store/question.ts";
import type { ActiveMessage, StoredMessage } from "../../ports/store/queue.ts";
import type { ScheduleStore } from "../../ports/store/schedule.ts";
import type { Session, SessionTotals } from "../../ports/store/session.ts";
import type { GateTraceSettings } from "../../ports/store/settings.ts";
import type { StepStore } from "../../ports/store/step.ts";
import type { FeatureRepositories, Store } from "../../ports/store/store.ts";
import type { SubscriptionStore } from "../../ports/store/subscription.ts";
import type { TaskStore } from "../../ports/store/task.ts";
import type {
  ThreadSummary,
  ThreadTurnMetrics,
} from "../../ports/store/thread.ts";
import type { TurnRecord } from "../../ports/store/turn.ts";
import { SqliteApprovals } from "./approvals.ts";
import { repairSteps } from "./compact-steps.ts";
import { SqliteExternals } from "./externals.ts";
import { SqliteGateQueries } from "./gate-queries.ts";
import {
  SqliteGateTraceSettings,
  SqliteGateTraces,
  type TraceLimits,
} from "./gate-store.ts";
import { agentActivity, turnSteps } from "./queries/agent-details.ts";
import { readTable, tableCounts } from "./queries/browse.ts";
import { readLog } from "./queries/log.ts";
import { metricsRollup, metricsTurns } from "./queries/metrics-rollup.ts";
import {
  listThreads,
  threadTainted,
  threadTurnMetrics,
  threadTurns,
} from "./queries/threads.ts";
import { SqliteQuestions } from "./questions.ts";
import { type MessageRow, now, toEnvelope, toStored } from "./rows.ts";
import { SqliteSchedules } from "./schedules.ts";
import { openDatabase } from "./schema.ts";
import {
  clearSession,
  getSession,
  saveSession,
  saveSessionTotals,
} from "./sessions.ts";
import { SqliteSteps } from "./steps.ts";
import { SqliteSubscriptions } from "./subscriptions.ts";
import { SqliteTasks } from "./tasks.ts";

export const DEFAULT_MAX_ATTEMPTS = 3;

// The feature repositories (`plans`, `feedback`, ...) are built from the shared
// database by each feature's `stores` slot in the constructor; this merge gives
// the class their types without naming a feature.
export interface SqliteStore extends FeatureRepositories {}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: see above
export class SqliteStore implements Store {
  private readonly db: Database.Database;
  readonly maxAttempts: number;
  readonly approvals: ApprovalStore;
  readonly questions: QuestionStore;
  readonly schedules: ScheduleStore;
  readonly steps: StepStore;
  readonly tasks: TaskStore;
  readonly externals: ExternalStore;
  readonly subscriptions: SubscriptionStore;
  readonly traceSettings: GateTraceSettings;
  readonly gateTraces: SqliteGateTraces;
  /** Rules versions already stored, so the files of each are written once. */
  private readonly seenVersions = new Set<string>();
  private readonly gateQueries: SqliteGateQueries;

  constructor(path: string, opts: { maxAttempts?: number } & TraceLimits = {}) {
    this.maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.db = openDatabase(path);
    this.traceSettings = new SqliteGateTraceSettings(this.db);
    this.gateTraces = new SqliteGateTraces(this.db, opts);
    this.gateQueries = new SqliteGateQueries(this.db);
    this.approvals = new SqliteApprovals(this.db);
    this.questions = new SqliteQuestions(this.db);
    this.schedules = new SqliteSchedules(this.db);
    this.steps = new SqliteSteps(this.db);
    this.tasks = new SqliteTasks(this.db);
    this.externals = new SqliteExternals(this.db);
    this.subscriptions = new SqliteSubscriptions(this.db);
    for (const s of adapterRegistry.stores)
      Object.assign(this, s.build(this.db));
  }

  /**
   * Strips and vacuums old steps once (compact-steps.ts). Only the server calls
   * it, after it took the database lock: a CLI command must never strip or
   * vacuum a database another server may be using. A failure must not stop the
   * server; the repair is idempotent and resumes on the next start.
   */
  repairSteps(log: (line: string) => void): void {
    try {
      repairSteps(this.db, { log });
    } catch (err) {
      log(`steps repair stopped: ${(err as Error).message}`);
    }
  }

  tableCounts(): { name: DbTable; rows: number }[] {
    return tableCounts(this.db);
  }

  readTable(
    table: DbTable,
    opts: { before: number | null; limit: number },
  ): TablePage {
    return readTable(this.db, table, opts);
  }

  activity(agent: AgentId, turnLimit?: number): AgentActivity {
    return agentActivity(this.db, agent, turnLimit);
  }

  turnSteps(agent: AgentId, messageId: string): TurnStep[] | undefined {
    return turnSteps(this.db, this.steps, agent, messageId);
  }

  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope {
    const env: Envelope = { ...msg, id: randomUUID(), createdAt: now() };
    this.db
      .prepare(
        `INSERT INTO messages (id, thread, from_agent, to_agent, kind, reply_to, cause, team, body, hops,
                               status, created_at, updated_at)
         VALUES (@id, @thread, @from, @to, @kind, @replyTo, @cause, @team, @body, @hops, 'queued', @createdAt, @createdAt)`,
      )
      .run({
        ...env,
        replyTo: env.replyTo ?? null,
        cause: env.cause ?? null,
        team: env.team ?? null,
      });
    return env;
  }

  claimNext(
    agent?: AgentId | null,
    opts: {
      instantiated?: readonly AgentId[];
      taskLimits?: Readonly<Record<AgentId, number>>;
      except?: readonly AgentId[];
    } = {},
  ): Envelope | null {
    return this.transaction(() => {
      const at = now();
      // Messages that already used every attempt are failed instead of claimed again.
      this.db
        .prepare(
          `UPDATE messages SET status = 'failed', updated_at = ?,
                  last_error = coalesce(last_error, 'max attempts reached')
           WHERE status = 'queued' AND attempts >= ?`,
        )
        .run(at, this.maxAttempts);
      const row = this.db
        .prepare(
          `UPDATE messages SET status = 'claimed', attempts = attempts + 1, updated_at = @at
           WHERE seq = (SELECT m.seq FROM messages m
                        WHERE m.status = 'queued' AND (@agent IS NULL OR m.to_agent = @agent)
                          AND m.to_agent NOT IN (SELECT value FROM json_each(@except))
                          -- Skip a message whose instance is busy (ADR 0049): any claimed
                          -- message to a static agent, or to an instantiated one in the thread.
                          AND NOT EXISTS (
                            SELECT 1 FROM messages c
                            WHERE c.status = 'claimed' AND c.to_agent = m.to_agent
                              AND (c.thread = m.thread
                                   OR m.to_agent NOT IN (SELECT value FROM json_each(@instantiated))))
                          -- A task's first message waits while its agent is at
                          -- max_concurrent_tasks (ADR 0067): tasks working, or
                          -- with a claimed message, count. Its own task does not:
                          -- a released retry would wait on its own slot forever.
                          AND NOT (m.kind = 'task' AND EXISTS (
                            SELECT 1 FROM json_each(@limits) l
                            WHERE l.key = m.to_agent
                              AND (SELECT count(*) FROM tasks t
                                   WHERE t.agent = m.to_agent AND t.thread <> m.thread
                                     AND (t.state = 'working' OR EXISTS (
                                       SELECT 1 FROM messages w
                                       WHERE w.thread = t.thread AND w.status = 'claimed')))
                                  >= l.value))
                        ORDER BY m.seq LIMIT 1)
           RETURNING *`,
        )
        .get({
          at,
          agent: agent ?? null,
          instantiated: JSON.stringify(opts.instantiated ?? []),
          limits: JSON.stringify(opts.taskLimits ?? {}),
          except: JSON.stringify(opts.except ?? []),
        }) as MessageRow | undefined;
      return row ? toEnvelope(row) : null;
    });
  }

  exhausted(): StoredMessage[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM messages WHERE status = 'queued' AND attempts >= ? ORDER BY seq",
      )
      .all(this.maxAttempts) as MessageRow[];
    return rows.map(toStored);
  }

  complete(id: string): void {
    this.transition(id, "claimed", "done", null);
  }

  release(id: string, error: string): void {
    this.transaction(() => {
      this.transition(id, "claimed", "queued", error);
      this.db
        .prepare(
          `UPDATE messages SET attempt_errors =
             json_insert(coalesce(attempt_errors, '[]'), '$[#]', ?) WHERE id = ?`,
        )
        .run(error, id);
    });
  }

  unclaim(id: string): void {
    const res = this.db
      .prepare(
        `UPDATE messages SET status = 'queued', attempts = max(attempts - 1, 0), updated_at = ?
         WHERE id = ? AND status = 'claimed'`,
      )
      .run(now(), id);
    if (res.changes === 0) throw new Error(`Message ${id} is not claimed`);
  }

  cancelThread(thread: string, reason: string, to?: string): string[] {
    return this.transaction(() => {
      const who = to === undefined ? "" : " AND to_agent = ?";
      const args = to === undefined ? [thread] : [thread, to];
      const ids = (
        this.db
          .prepare(
            `SELECT id FROM messages WHERE thread = ? AND status IN ('queued', 'claimed')${who} ORDER BY seq`,
          )
          .all(...args) as { id: string }[]
      ).map((r) => r.id);
      this.db
        .prepare(
          `UPDATE messages SET status = 'failed', last_error = ?, updated_at = ?
           WHERE thread = ? AND status IN ('queued', 'claimed')${who}`,
        )
        .run(reason, now(), ...args);
      return ids;
    });
  }

  fail(id: string, reason: string): void {
    const res = this.db
      .prepare(
        "UPDATE messages SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?",
      )
      .run(reason, now(), id);
    if (res.changes === 0) throw new Error(`No message ${id}`);
  }

  recover(): number {
    return this.db
      .prepare(
        "UPDATE messages SET status = 'queued', updated_at = ? WHERE status = 'claimed'",
      )
      .run(now()).changes;
  }

  queuedCounts(): Record<AgentId, number> {
    const rows = this.db
      .prepare(
        "SELECT to_agent AS agent, count(*) AS n FROM messages WHERE status = 'queued' GROUP BY to_agent",
      )
      .all() as { agent: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.agent, r.n]));
  }

  get(id: string): StoredMessage | null {
    const row = this.db
      .prepare("SELECT * FROM messages WHERE id = ?")
      .get(id) as MessageRow | undefined;
    return row ? toStored(row) : null;
  }

  history(agent: AgentId, thread: string, limit: number): Envelope[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE thread = @thread AND (from_agent = @agent OR to_agent = @agent)
         ORDER BY seq DESC LIMIT @limit`,
      )
      .all({ thread, agent, limit }) as MessageRow[];
    return rows.reverse().map(toEnvelope);
  }

  threadTurns(thread: string): number {
    return threadTurns(this.db, thread);
  }

  threadTainted(thread: string): boolean {
    return threadTainted(this.db, thread);
  }

  threads(limit?: number): ThreadSummary[] {
    return listThreads(this.db, limit);
  }

  threadTurnMetrics(thread: string): ThreadTurnMetrics[] {
    return threadTurnMetrics(this.db, thread);
  }

  metrics(query: MetricsQuery): MetricsResult {
    return metricsRollup(this.db, query);
  }

  metricsTurns(query: MetricsTurnsQuery): { rows: MetricsTurnRow[] } {
    return metricsTurns(this.db, query);
  }

  threadMessages(thread: string): StoredMessage[] {
    return (
      this.db
        .prepare("SELECT * FROM messages WHERE thread = ? ORDER BY seq")
        .all(thread) as MessageRow[]
    ).map(toStored);
  }

  activeBefore(iso: string): ActiveMessage[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM messages
           WHERE status IN ('queued', 'claimed') AND updated_at < ?
           ORDER BY updated_at, seq`,
        )
        .all(iso) as MessageRow[]
    ).map((row) => ({ ...toStored(row), updatedAt: row.updated_at ?? "" }));
  }

  /** The row and its trace commit together (ADR 0153); a trace that fails to store is logged, the row stays. */
  audit(entry: AuditEntry): void {
    this.db
      .transaction(() => {
        const { lastInsertRowid } = this.db
          .prepare(
            `INSERT INTO audit (agent, action, args_json, decision, rule, message_id, created_at,
                              facts_json, base_decision, base_rule, layer, rules_version, action_term)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            entry.agent,
            entry.action,
            JSON.stringify(entry.args),
            entry.decision,
            entry.rule,
            entry.messageId ?? null,
            now(),
            entry.facts ? JSON.stringify(entry.facts) : null,
            entry.base?.decision ?? null,
            entry.base?.rule ?? null,
            entry.layer ?? null,
            entry.rulesVersion ?? null,
            entry.term ?? null,
          );
        if (entry.trace)
          this.gateTraces.insert(Number(lastInsertRowid), entry.trace);
        this.keepVersion(entry);
      })
      .immediate();
  }

  /** The files of an audited rules version, once per version. */
  private keepVersion({ rulesVersion, rulesFiles }: AuditEntry): void {
    if (!rulesVersion || !rulesFiles || this.seenVersions.has(rulesVersion)) {
      return;
    }
    this.db
      .prepare(
        "INSERT OR IGNORE INTO rules_versions (hash, files_json) VALUES (?, ?)",
      )
      .run(rulesVersion, JSON.stringify(rulesFiles));
    this.seenVersions.add(rulesVersion);
  }

  gateDecisions(f: GateDecisionFilter) {
    return this.gateQueries.gateDecisions(f);
  }

  gateDecision(id: number) {
    return this.gateQueries.gateDecision(id);
  }

  gateRulesFiles(hash: string) {
    return this.gateQueries.gateRulesFiles(hash);
  }

  gateChanged(rule: string, since: string) {
    return this.gateQueries.gateChanged(rule, since);
  }

  saveTurn(turn: TurnRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO turns (message_id, agent, output_text, tool_calls_json, created_at, metrics_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        turn.messageId,
        turn.agent,
        turn.outputText,
        JSON.stringify(turn.toolCalls),
        now(),
        turn.metrics ? JSON.stringify(turn.metrics) : null,
      );
  }

  getSession(agent: AgentId, thread: string): Session | null {
    return getSession(this.db, agent, thread);
  }

  saveSession(agent: AgentId, thread: string, session: Session): void {
    saveSession(this.db, agent, thread, session);
  }

  saveSessionTotals(
    agent: AgentId,
    thread: string,
    totals: SessionTotals,
  ): void {
    saveSessionTotals(this.db, agent, thread, totals);
  }

  clearSession(agent: AgentId, thread: string): void {
    clearSession(this.db, agent, thread);
  }

  log(opts: { thread?: string; limit?: number } = {}): LogRow[] {
    return readLog(this.db, opts);
  }

  /**
   * Takes the write lock at the start (ADR 0187). A plain BEGIN takes it at the
   * first write, and after a read SQLite then fails at once when another process
   * is writing: `busy_timeout` does not apply. Nested ones are savepoints.
   */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  close(): void {
    this.db.close();
  }

  private transition(
    id: string,
    from: MessageStatus,
    to: MessageStatus,
    error: string | null,
  ): void {
    const res = this.db
      .prepare(
        `UPDATE messages SET status = ?, last_error = coalesce(?, last_error), updated_at = ?
         WHERE id = ? AND status = ?`,
      )
      .run(to, error, now(), id, from);
    if (res.changes === 0) {
      const current = this.get(id);
      throw new Error(
        current
          ? `Message ${id} is ${current.status}, expected ${from}`
          : `No message ${id}`,
      );
    }
  }
}
