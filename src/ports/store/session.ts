import type { AgentId } from "../../core/domain/types.ts";

/** A Claude Code session and the hash of the system prompt it started with. */
export type Session = { id: string; promptHash: string | null };

export interface SessionRepo {
  /** The Claude Code session id for an agent's thread, if one was saved. */
  getSession(agent: AgentId, thread: string): Session | null;
  saveSession(agent: AgentId, thread: string, session: Session): void;
  clearSession(agent: AgentId, thread: string): void;
}
