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
  Resolution,
} from "../domain/values.ts";

export type {
  FeedbackCategory,
  FeedbackSource,
  FeedbackStatus,
  Rating,
  Resolution,
};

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
  | { kind: "task"; taskId: string; agent: AgentId; by: AgentId; at: string };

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

/** What code that reads or writes feedback takes: the feedback repository, under the name callers use. */
export type FeedbackRepos = { readonly feedback: FeedbackStore };

// The feature adds its repository to the store port; core never names it.
declare module "../../../ports/store/store.ts" {
  interface FeatureRepositories extends FeedbackRepos {}
}
