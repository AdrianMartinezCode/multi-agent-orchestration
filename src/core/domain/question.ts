// Questions an agent asks the human (ADR 0055): pending until answered.
import type { AgentId } from "./types.ts";

export type Question = {
  /** Short id the human types: `pnpm cli answer <id> "<text>"`. */
  id: string;
  agent: AgentId;
  thread: string;
  /** The message whose turn asked. */
  messageId: string;
  question: string;
  /** Choices the agent offered; empty for a free-text question. */
  options: string[];
  /** Whether several options may be chosen. */
  multiple: boolean;
  status: "pending" | "answered";
  answer?: string;
  createdAt: string;
  answeredAt?: string;
  /**
   * `cancel`: dismissed with its thread, without an answer (ADR 0093).
   * `relayed`: an outside session the human trusts answered, with no Confirm (ADR 0146).
   */
  answeredBy?: "human" | "relayed" | "cancel";
  /**
   * An answer an outside session relays for its human. It sends nothing: the
   * human confirms it on the page (ADR 0144). The last one wins, and it stays on
   * the row after the answer as the record.
   */
  proposal?: {
    choices?: string[];
    text?: string;
    /** The one line the page shows: what `answerText` makes of the choices and text. */
    answer: string;
    by: string;
    /** When it was proposed; the page's confirm carries it. */
    at: string;
  };
};
