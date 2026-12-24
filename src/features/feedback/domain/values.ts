// The values feedback may take (ADR 0126), as types and as runtime lists the
// tools, routes and store check against.
import { allOf } from "../../../core/domain/all-of.ts";

export type Rating = "good" | "mixed" | "bad";

/**
 * Who judged: the person using the client, the client's own model, an agent
 * that rated a subtask it asked for (ADR 0169), or a reading of the human's
 * reaction made by the server (ADR 0172). Outside callers give user or model.
 */
export type FeedbackSource = "user" | "model" | "agent" | "reaction";

/** Fixed labels, so feedback can be counted and grouped, not only read. */
export type FeedbackCategory =
  | "wrong"
  | "incomplete"
  | "ignored-instructions"
  | "off-scope"
  | "quality"
  | "too-slow"
  | "too-costly"
  | "unsafe"
  | "great"
  | "other";

/**
 * noted: stored, nothing to triage (a plain good rating); new: needs triage
 * but no triage task runs; triaging: the feedback agent works on it; the rest
 * are its outcomes.
 */
export type FeedbackStatus =
  | "noted"
  | "new"
  | "triaging"
  | "applied"
  | "handed-off"
  | "dismissed";

/** The outcomes `resolve` may set. */
export type Resolution = "applied" | "handed-off" | "dismissed";

export const RATINGS = allOf<Rating>()(["good", "mixed", "bad"]);

export const SOURCES = allOf<FeedbackSource>()([
  "user",
  "model",
  "agent",
  "reaction",
]);

/** What an outside caller or the human may pass as the source. */
export const GIVEN_SOURCES: FeedbackSource[] = ["user", "model"];

export const CATEGORIES = allOf<FeedbackCategory>()([
  "wrong",
  "incomplete",
  "ignored-instructions",
  "off-scope",
  "quality",
  "too-slow",
  "too-costly",
  "unsafe",
  "great",
  "other",
]);

export const FEEDBACK_STATUSES = allOf<FeedbackStatus>()([
  "noted",
  "new",
  "triaging",
  "applied",
  "handed-off",
  "dismissed",
]);

export const RESOLUTIONS = allOf<Resolution>()([
  "applied",
  "handed-off",
  "dismissed",
]);
