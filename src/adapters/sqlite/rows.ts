import type { TurnMetrics } from "../../core/domain/metrics.ts";
import type {
  Envelope,
  GateDecision,
  MessageStatus,
  ToolCall,
} from "../../core/domain/types.ts";
import type { AuditEntry } from "../../ports/store/audit.ts";
import type { StoredMessage } from "../../ports/store/queue.ts";
import type { TurnRecord } from "../../ports/store/turn.ts";

// SQLite row shapes and their mapping to domain types.

export type MessageRow = {
  id: string;
  thread: string;
  from_agent: string;
  to_agent: string;
  kind: Envelope["kind"];
  reply_to: string | null;
  cause: string | null;
  team: string | null;
  body: string;
  hops: number;
  status: MessageStatus;
  attempts: number;
  last_error: string | null;
  attempt_errors?: string | null;
  created_at: string;
  updated_at?: string;
};

export type AuditRow = {
  agent: string;
  action: string;
  args_json: string;
  decision: GateDecision;
  rule: string;
  message_id: string | null;
};

export type TurnRow = {
  message_id: string;
  agent: string;
  output_text: string;
  tool_calls_json: string;
  metrics_json?: string | null;
};

export function toEnvelope(row: MessageRow): Envelope {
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
  if (row.cause !== null) env.cause = row.cause;
  if (row.team !== null) env.team = row.team;
  return env;
}

export function toStored(row: MessageRow): StoredMessage {
  const msg: StoredMessage = {
    ...toEnvelope(row),
    status: row.status,
    attempts: row.attempts,
  };
  if (row.last_error !== null) msg.lastError = row.last_error;
  if (row.attempt_errors)
    msg.attemptErrors = JSON.parse(row.attempt_errors) as string[];
  return msg;
}

export function toAuditEntry(row: AuditRow): AuditEntry {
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

export function toTurn(row: TurnRow): TurnRecord {
  return {
    messageId: row.message_id,
    agent: row.agent,
    outputText: row.output_text,
    toolCalls: JSON.parse(row.tool_calls_json) as ToolCall[],
    ...(row.metrics_json && {
      metrics: JSON.parse(row.metrics_json) as TurnMetrics,
    }),
  };
}

export const now = () => new Date().toISOString();

/**
 * A runtime list of every member of the union `T`: a member missing from the
 * list, or one `T` does not have, fails the typecheck. Compile-time only.
 */
export const allOf =
  <T extends string>() =>
  <const L extends readonly T[]>(
    list: L & ([Exclude<T, L[number]>] extends [never] ? unknown : never),
  ): L =>
    list;
