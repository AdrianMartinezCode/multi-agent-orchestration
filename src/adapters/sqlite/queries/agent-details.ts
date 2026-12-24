import type Database from "better-sqlite3";
import type { TurnMetrics } from "../../../core/domain/metrics.ts";
import type { TurnStep } from "../../../core/domain/steps.ts";
import type { AgentId } from "../../../core/domain/types.ts";
import type { AgentActivity } from "../../../ports/store/agent-activity.ts";
import type { StepStore } from "../../../ports/store/step.ts";
import {
  type AuditRow,
  type MessageRow,
  toAuditEntry,
  toStored,
} from "../rows.ts";

/** The steps of a turn of `agent`, or undefined when the message is not that agent's turn. */
export function turnSteps(
  db: Database.Database,
  steps: StepStore,
  agent: AgentId,
  messageId: string,
): TurnStep[] | undefined {
  const turn = db
    .prepare("SELECT 1 FROM turns WHERE message_id = ? AND agent = ?")
    .get(messageId, agent);
  return turn ? steps.forMessage(messageId) : undefined;
}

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
  const countSteps = db.prepare(
    "SELECT COUNT(*) AS n FROM turn_steps WHERE message_id = ?",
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
    stepCount: (countSteps.get(r.message_id) as { n: number }).n,
    audit: (auditFor.all(r.message_id) as AuditRow[]).map(toAuditEntry),
    ...(r.metrics_json && {
      metrics: JSON.parse(r.metrics_json) as TurnMetrics,
    }),
  }));

  return { sessions, pending, turns };
}
