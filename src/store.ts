import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type {
  AgentId,
  Envelope,
  GateDecision,
  MessageStatus,
  ToolCall,
} from "./types.ts";

/** A message as stored, with its delivery state. */
export type StoredMessage = Envelope & {
  status: MessageStatus;
  attempts: number;
  lastError?: string;
};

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
};

export type LogRow =
  | { type: "message"; at: string; message: StoredMessage }
  | { type: "audit"; at: string; entry: AuditEntry }
  | { type: "turn"; at: string; turn: TurnRecord };

export interface Store {
  /** Writes a new queued message and returns it with its id. Durable once this returns. */
  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope;
  /** Oldest queued message (optionally for one receiver) → claimed, attempts + 1. */
  claimNext(agent?: AgentId): Envelope | null;
  /** claimed → done. */
  complete(id: string): void;
  /** claimed → queued with the error recorded, so the message is redelivered. */
  release(id: string, error: string): void;
  /** Any status → failed with the reason recorded. Never claimed again. */
  fail(id: string, reason: string): void;
  /** Every claimed message → queued. Call once on startup (single process, no leases yet). */
  recover(): number;
  get(id: string): StoredMessage | null;
  /** Last `limit` messages in `thread` sent or received by `agent`, oldest first. */
  history(agent: AgentId, thread: string, limit: number): Envelope[];
  audit(entry: AuditEntry): void;
  saveTurn(turn: TurnRecord): void;
  /** Messages, gate decisions and turns, oldest first (the last `limit` rows). */
  log(opts?: { thread?: string; limit?: number }): LogRow[];
  /** Runs `fn` in one transaction; everything in it commits or rolls back together. */
  transaction<T>(fn: () => T): T;
  close(): void;
}

export const DEFAULT_MAX_ATTEMPTS = 3;
const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT NOT NULL UNIQUE,
  thread      TEXT NOT NULL,
  from_agent  TEXT NOT NULL,
  to_agent    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  reply_to    TEXT,
  body        TEXT NOT NULL,
  hops        INTEGER NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'done', 'failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  lease_until TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_queue ON messages (status, to_agent, seq);
CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread, seq);

CREATE TABLE IF NOT EXISTS audit (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  agent      TEXT NOT NULL,
  action     TEXT NOT NULL,
  args_json  TEXT NOT NULL,
  decision   TEXT NOT NULL,
  rule       TEXT NOT NULL,
  message_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS turns (
  message_id      TEXT PRIMARY KEY,
  agent           TEXT NOT NULL,
  output_text     TEXT NOT NULL,
  tool_calls_json TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
`;

type MessageRow = {
  id: string;
  thread: string;
  from_agent: string;
  to_agent: string;
  kind: Envelope["kind"];
  reply_to: string | null;
  body: string;
  hops: number;
  status: MessageStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
};

type AuditRow = {
  agent: string;
  action: string;
  args_json: string;
  decision: GateDecision;
  rule: string;
  message_id: string | null;
};

type TurnRow = {
  message_id: string;
  agent: string;
  output_text: string;
  tool_calls_json: string;
};

function toEnvelope(row: MessageRow): Envelope {
  const env: Envelope = {
    id: row.id,
    thread: row.thread,
    from: row.from_agent,
    to: row.to_agent,
    kind: row.kind,
    body: row.body,
    hops: row.hops,
    createdAt: row.created_at,
  };
  if (row.reply_to !== null) env.replyTo = row.reply_to;
  return env;
}

function toStored(row: MessageRow): StoredMessage {
  const msg: StoredMessage = {
    ...toEnvelope(row),
    status: row.status,
    attempts: row.attempts,
  };
  if (row.last_error !== null) msg.lastError = row.last_error;
  return msg;
}

function toAuditEntry(row: AuditRow): AuditEntry {
  const entry: AuditEntry = {
    agent: row.agent,
    action: row.action,
    args: JSON.parse(row.args_json) as Record<string, unknown>,
    decision: row.decision,
    rule: row.rule,
  };
  if (row.message_id !== null) entry.messageId = row.message_id;
  return entry;
}

function toTurn(row: TurnRow): TurnRecord {
  return {
    messageId: row.message_id,
    agent: row.agent,
    outputText: row.output_text,
    toolCalls: JSON.parse(row.tool_calls_json) as ToolCall[],
  };
}

const now = () => new Date().toISOString();

export class SqliteStore implements Store {
  private readonly db: Database.Database;
  private readonly maxAttempts: number;

  constructor(path: string, opts: { maxAttempts?: number } = {}) {
    this.maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.pragma("busy_timeout = 5000");
    const version = this.db.pragma("user_version", { simple: true }) as number;
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `Database schema version ${version} is newer than this code (${SCHEMA_VERSION})`,
      );
    }
    this.db.exec(SCHEMA);
    this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }

  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope {
    const env: Envelope = { ...msg, id: randomUUID(), createdAt: now() };
    this.db
      .prepare(
        `INSERT INTO messages (id, thread, from_agent, to_agent, kind, reply_to, body, hops,
                               status, created_at, updated_at)
         VALUES (@id, @thread, @from, @to, @kind, @replyTo, @body, @hops, 'queued', @createdAt, @createdAt)`,
      )
      .run({ ...env, replyTo: env.replyTo ?? null });
    return env;
  }

  claimNext(agent?: AgentId): Envelope | null {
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
           WHERE seq = (SELECT seq FROM messages
                        WHERE status = 'queued' AND (@agent IS NULL OR to_agent = @agent)
                        ORDER BY seq LIMIT 1)
           RETURNING *`,
        )
        .get({ at, agent: agent ?? null }) as MessageRow | undefined;
      return row ? toEnvelope(row) : null;
    });
  }

  complete(id: string): void {
    this.transition(id, "claimed", "done", null);
  }

  release(id: string, error: string): void {
    this.transition(id, "claimed", "queued", error);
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

  audit(entry: AuditEntry): void {
    this.db
      .prepare(
        `INSERT INTO audit (agent, action, args_json, decision, rule, message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.agent,
        entry.action,
        JSON.stringify(entry.args),
        entry.decision,
        entry.rule,
        entry.messageId ?? null,
        now(),
      );
  }

  saveTurn(turn: TurnRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO turns (message_id, agent, output_text, tool_calls_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        turn.messageId,
        turn.agent,
        turn.outputText,
        JSON.stringify(turn.toolCalls),
        now(),
      );
  }

  log(opts: { thread?: string; limit?: number } = {}): LogRow[] {
    const thread = opts.thread ?? null;
    const limit = opts.limit ?? 100;
    // Audit rows and turns belong to a thread through the message whose turn produced them.
    // Ties on created_at keep insertion order within a source; across sources a turn's
    // effects (messages, audit, turn) are written in that order by the loop.
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT 'message' AS src, 0 AS ord, seq, created_at, id AS key FROM messages
           WHERE @thread IS NULL OR thread = @thread
           UNION ALL
           SELECT 'audit', 1, a.seq, a.created_at, CAST(a.seq AS TEXT) FROM audit a
           LEFT JOIN messages m ON m.id = a.message_id
           WHERE @thread IS NULL OR m.thread = @thread
           UNION ALL
           SELECT 'turn', 2, 0, t.created_at, t.message_id FROM turns t
           JOIN messages m ON m.id = t.message_id
           WHERE @thread IS NULL OR m.thread = @thread
         )
         ORDER BY created_at DESC, ord DESC, seq DESC
         LIMIT @limit`,
      )
      .all({ thread, limit }) as {
      src: LogRow["type"];
      created_at: string;
      key: string;
    }[];

    const getMessage = this.db.prepare("SELECT * FROM messages WHERE id = ?");
    const getAudit = this.db.prepare("SELECT * FROM audit WHERE seq = ?");
    const getTurn = this.db.prepare("SELECT * FROM turns WHERE message_id = ?");
    return rows.reverse().map((r): LogRow => {
      switch (r.src) {
        case "message":
          return {
            type: "message",
            at: r.created_at,
            message: toStored(getMessage.get(r.key) as MessageRow),
          };
        case "audit":
          return {
            type: "audit",
            at: r.created_at,
            entry: toAuditEntry(getAudit.get(Number(r.key)) as AuditRow),
          };
        default:
          return {
            type: "turn",
            at: r.created_at,
            turn: toTurn(getTurn.get(r.key) as TurnRow),
          };
      }
    });
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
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
