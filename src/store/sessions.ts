import type Database from "better-sqlite3";
import type { AgentId } from "../types.ts";
import { now } from "./rows.ts";

/** Claude Code session ids per agent and thread (ADR 0025). */
export function getSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
): string | null {
  const row = db
    .prepare("SELECT session_id FROM sessions WHERE agent = ? AND thread = ?")
    .get(agent, thread) as { session_id: string } | undefined;
  return row?.session_id ?? null;
}

export function saveSession(
  db: Database.Database,
  agent: AgentId,
  thread: string,
  sessionId: string,
): void {
  db.prepare(
    `INSERT INTO sessions (agent, thread, session_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (agent, thread) DO UPDATE SET session_id = excluded.session_id,
                                               updated_at = excluded.updated_at`,
  ).run(agent, thread, sessionId, now());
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
