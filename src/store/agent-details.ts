import type Database from "better-sqlite3";
import type { TurnStep } from "../core/domain/steps.ts";
import type { AgentId } from "../core/domain/types.ts";
import type { TurnMetrics } from "../metrics.ts";
import {
  type AuditRow,
  type MessageRow,
  toAuditEntry,
  toStored,
} from "./rows.ts";
import type { StepStore } from "./steps.ts";
import type { AuditEntry, StoredMessage } from "./types.ts";

export type SessionInfo = {
  thread: string;
  sessionId: string;
  promptHash: string | null;
  updatedAt: string;
};

/** A committed turn with what started it and what it did. */
export type TurnDetail = {
  messageId: string;
  thread: string;
  /** Who sent the message the turn delivered. */
  from: string;
  trigger: string;
  output: string;
  at: string;
  steps: TurnStep[];
  audit: AuditEntry[];
  /** What the turn used (ADR 0053); absent for turns from before metrics were kept. */
  metrics?: TurnMetrics;
};

/** What the store knows about one agent (ADR 0045). */
export type AgentActivity = {
  sessions: SessionInfo[];
  /** Messages to the agent still queued or being worked on, oldest first. */
  pending: StoredMessage[];
  /** The agent's last turns, newest first. */
  turns: TurnDetail[];
};

export function agentActivity(
  db: Database.Database,
  steps: StepStore,
  agent: AgentId,
  turnLimit = 20,
): AgentActivity {
  const sessions = (
    db
      .prepare(
        "SELECT thread, session_id, prompt_hash, updated_at FROM sessions WHERE agent = ? ORDER BY updated_at DESC",
      )
      .all(agent) as {
      thread: string;
      session_id: string;
      prompt_hash: string | null;
      updated_at: string;
    }[]
  ).map((r) => ({
    thread: r.thread,
    sessionId: r.session_id,
    promptHash: r.prompt_hash,
    updatedAt: r.updated_at,
  }));

  const pending = (
    db
      .prepare(
        "SELECT * FROM messages WHERE to_agent = ? AND status IN ('queued', 'claimed') ORDER BY seq",
      )
      .all(agent) as MessageRow[]
  ).map(toStored);

  const auditFor = db.prepare(
    "SELECT * FROM audit WHERE message_id = ? ORDER BY seq",
  );
  const turns = (
    db
      .prepare(
        `SELECT t.message_id, t.output_text, t.created_at, t.metrics_json, m.thread, m.from_agent, m.body
         FROM turns t JOIN messages m ON m.id = t.message_id
         WHERE t.agent = ? ORDER BY t.created_at DESC, m.seq DESC LIMIT ?`,
      )
      .all(agent, turnLimit) as {
      message_id: string;
      output_text: string;
      created_at: string;
      metrics_json: string | null;
      thread: string;
      from_agent: string;
      body: string;
    }[]
  ).map((r) => ({
    messageId: r.message_id,
    thread: r.thread,
    from: r.from_agent,
    trigger: r.body,
    output: r.output_text,
    at: r.created_at,
    steps: steps.forMessage(r.message_id),
    audit: (auditFor.all(r.message_id) as AuditRow[]).map(toAuditEntry),
    ...(r.metrics_json && {
      metrics: JSON.parse(r.metrics_json) as TurnMetrics,
    }),
  }));

  return { sessions, pending, turns };
}
