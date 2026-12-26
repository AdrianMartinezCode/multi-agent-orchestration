import type { AgentId } from "../../core/domain/types.ts";

/**
 * A session's running totals as its last committed turn's result gave them
 * (ADR 0175): Claude Code results carry the session's totals so far, also
 * after a resume, so a turn's own share is its result minus these.
 */
export type SessionTotals = {
  sessionId: string;
  costUsd?: number;
  input: number;
  cached: number;
  output: number;
  /**
   * Cost beyond `costUsd` that failed runs already charged to the thread's task
   * (ADR 0190).
   */
  chargedUsd?: number;
};

/** A Claude Code session and the hash of the system prompt it started with. */
export type Session = {
  id: string;
  promptHash: string | null;
  totals?: SessionTotals;
};

export interface SessionRepo {
  /** The Claude Code session id for an agent's thread, if one was saved. */
  getSession(agent: AgentId, thread: string): Session | null;
  /** Saves the id and prompt hash; the totals are kept (they name their session). */
  saveSession(agent: AgentId, thread: string, session: Session): void;
  /** Saves the running totals of the thread's saved session. */
  saveSessionTotals(
    agent: AgentId,
    thread: string,
    totals: SessionTotals,
  ): void;
  clearSession(agent: AgentId, thread: string): void;
}
