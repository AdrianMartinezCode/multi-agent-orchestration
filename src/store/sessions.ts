import type Database from "better-sqlite3";
import type { AgentId } from "../core/domain/types.ts";
import { now } from "./rows.ts";

/** A Claude Code session and the hash of the system prompt it started with. */
export type Session = { id: string; promptHash: string | null };

/** Claude Code session ids per agent and thread (ADR 0025, 0029). */
export function getSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
): Session | null {
  const row = db
    .prepare(
      "SELECT session_id, prompt_hash FROM sessions WHERE agent = ? AND thread = ?",
    )
    .get(agent, thread) as
    | { session_id: string; prompt_hash: string | null }
    | undefined;
  return row ? { id: row.session_id, promptHash: row.prompt_hash } : null;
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
