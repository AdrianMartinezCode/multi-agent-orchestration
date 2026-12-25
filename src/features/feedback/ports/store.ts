// Feedback on a finished task's result (ADR 0126): one record per giver and
// task, updated when the giver sends it again, with what the feedback agent
// did about it. Deciding what to do is not done here (src/features/feedback/).
// The allowed values and their lists (`RATINGS`, ...) are in ../domain/values.ts.
import type { AgentId } from "../../../core/domain/types.ts";
import type { Caller } from "../../../ports/store/task.ts";

import type {
  FeedbackCategory,
  FeedbackSource,
  FeedbackStatus,
  Rating,
  ReactionSettings,
  ReadOutcome,
  Resolution,
} from "../domain/values.ts";

export type {
  FeedbackCategory,
  FeedbackSource,
  FeedbackStatus,
  Rating,
  ReactionSettings,
  ReadOutcome,
  Resolution,
};

/** What the rated agent said of a proposed note; `failed` is no usable answer (ADR 0184). */
export type ReviewVerdict = "accept" | "reject" | "unsure" | "failed";

/** Something done about a feedback, kept as its provenance. */
export type FeedbackAction =
  | {
      kind: "memory";
      op: "remember" | "forget";
      agent: AgentId;
      scope: "role" | "project";
      topic: string;
      note: string;
      by: AgentId;
      at: string;
    }
  | { kind: "task"; taskId: string; agent: AgentId; by: AgentId; at: string }
  | {
      /** The rated agent's review of a note proposed for it (ADR 0184). */
      kind: "review";
      op: "remember" | "forget";
      scope: "role" | "project";
      topic: string;
      note: string;
      agent: AgentId;
      verdict: ReviewVerdict;
      reason: string;
      model: string;
      costUsd: number | null;
      /** The triage task the note was proposed in. */
      task: string;
      at: string;
    };

export type Feedback = {
  /** `fb_` + 8 hex. */
  id: string;
  taskId: string;
  /** The agent whose result was rated. */
  agent: AgentId;
  givenBy: Caller;
  source: FeedbackSource;
  rating: Rating;
  categories: FeedbackCategory[];
  comment?: string;
  /** What the right result would have been. */
  expected?: string;
  /** The human's words a reaction rating was read from (ADR 0172). */
  quote?: string;
  status: FeedbackStatus;
  triageTaskId?: string;
  /** The feedback agent's summary of what it did and why. */
  resolution?: string;
  actions: FeedbackAction[];
  createdAt: string;
  updatedAt: string;
};

export type NewFeedback = {
  taskId: string;
  agent: AgentId;
  givenBy: Caller;
  source: FeedbackSource;
  rating: Rating;
  categories: FeedbackCategory[];
  comment?: string;
  expected?: string;
  quote?: string;
  status: FeedbackStatus;
};

export type FeedbackQuery = {
  givenBy?: Caller;
  agent?: AgentId;
  taskId?: string;
  status?: FeedbackStatus;
  limit?: number;
};

export interface FeedbackStore {
  get(id: string): Feedback | null;
  /** The giver's feedback on a task, if any. */
  of(taskId: string, givenBy: Caller): Feedback | null;
  /** Newest first. */
  list(q?: FeedbackQuery): Feedback[];
  /** The feedback whose triage task this is, if any. */
  byTriageTask(taskId: string): Feedback | null;
  /**
   * Stores new feedback, or replaces the giver's earlier feedback on the task:
   * the id stays, the outcome is cleared.
   */
  upsert(f: NewFeedback): Feedback;
  setTriage(
    id: string,
    triageTaskId: string | null,
    status: FeedbackStatus,
  ): Feedback;
  addAction(id: string, action: FeedbackAction): Feedback;
  resolve(id: string, status: Resolution, resolution: string): Feedback;
}

/** Whether reactions are read and how much (ADR 0172), kept in the `settings` table. */
export interface ReactionSettingsStore {
  /** The stored value, or the default (off) when there is none or it cannot be read. */
  get(): ReactionSettings;
  /** Throws on a value out of range. */
  put(settings: ReactionSettings): void;
}

/** What became of a message read, set when its read ends. */
export type ReadResult = {
  taskId?: string | null;
  rating: Rating | "none" | null;
  costUsd: number | null;
  outcome: ReadOutcome;
};

/** The messages read, to read each once, cap the calls a day and measure the cost (ADR 0172). */
export interface ReactionReads {
  /**
   * Notes that the message `key` is being read; false when it already was, so
   * the caller skips it. `at` is the time, ISO, for tests and a pinned clock.
   */
  claim(
    key: string,
    session: string,
    taskId: string | null,
    at?: string,
  ): boolean;
  finish(key: string, result: ReadResult): void;
  /** Reads that called the reader on this UTC day (`YYYY-MM-DD`): every one but those with no candidate task. */
  callsToday(dayUtc: string): number;
}

/** What code that reads or writes feedback takes: the feedback repository, under the name callers use. */
export type FeedbackRepos = { readonly feedback: FeedbackStore };

/** What the reaction flow takes besides the feedback itself. */
export type ReactionRepos = {
  readonly reactionSettings: ReactionSettingsStore;
  readonly reactionReads: ReactionReads;
};

// The feature adds its repositories to the store port; core never names them.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends FeedbackRepos, ReactionRepos {}
}
