// The facts a metrics query reads, as the core aggregates them into series,
// failure lists and per-turn rows (`core/app/queries/metrics-series.ts`). The
// SQLite adapter builds them from its tables.

import type { TurnMetrics } from "../../core/domain/metrics.ts";

/** One committed turn, with the model calls the chain made for it. */
export type TurnFact = {
  /** The message the turn answered. */
  message: string;
  agent: string;
  thread: string;
  at: string;
  metrics?: TurnMetrics;
  /** Chain candidates tried or skipped, or 1 for a call with no chain. */
  attempts: number;
  /** Candidates after the first that answered. */
  fallbacks: number;
  /** The error of an earlier try of the message, which then went through. */
  error?: string;
};

/** A message that died after at least one try; it never committed a turn. */
export type FailFact = {
  message: string;
  agent: string;
  thread: string;
  at: string;
  /** Tries it got (`messages.attempts`). */
  attempts: number;
  error?: string;
};

export type TaskFact = {
  id: string;
  agent: string;
  thread: string;
  budgetUsd: number | null;
  costUsd: number;
  /** Updated at or after `since`: its cost and budget count in the range. */
  inRange: boolean;
};

export type Facts = { turns: TurnFact[]; fails: FailFact[]; tasks: TaskFact[] };
