import type Database from "better-sqlite3";
import type { AgentId } from "../../core/domain/types.ts";
import type { Session, SessionTotals } from "../../ports/store/session.ts";
import { now } from "./rows.ts";

/** Claude Code session ids per agent and thread (ADR 0025, 0029). */
export function getSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
): Session | null {
  const row = db
    .prepare(
      "SELECT session_id, prompt_hash, totals_json FROM sessions WHERE agent = ? AND thread = ?",
    )
    .get(agent, thread) as
    | {
        session_id: string;
        prompt_hash: string | null;
        totals_json: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.session_id,
    promptHash: row.prompt_hash,
    ...(row.totals_json && {
      totals: JSON.parse(row.totals_json) as SessionTotals,
    }),
  };
}

export function saveSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
  session: Session,
): void {
  db.prepare(
    `INSERT INTO sessions (agent, thread, session_id, prompt_hash, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (agent, thread) DO UPDATE SET session_id = excluded.session_id,
                                               prompt_hash = excluded.prompt_hash,
                                               updated_at = excluded.updated_at`,
  ).run(agent, thread, session.id, session.promptHash, now());
}

/** The running totals of a session (ADR 0175); a no-op when none is saved. */
export function saveSessionTotals(
  db: Database.Database,
  agent: AgentId,
  thread: string,
  totals: SessionTotals,
): void {
  db.prepare(
    "UPDATE sessions SET totals_json = ? WHERE agent = ? AND thread = ?",
  ).run(JSON.stringify(totals), agent, thread);
}

export function clearSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
): void {
  db.prepare("DELETE FROM sessions WHERE agent = ? AND thread = ?").run(
    agent,
    thread,
  );
}
