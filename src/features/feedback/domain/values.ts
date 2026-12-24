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

/** The model aliases the reaction reader may use (ADR 0172). */
export type ReactionModel = "haiku" | "sonnet";
export const REACTION_MODELS = allOf<ReactionModel>()(["haiku", "sonnet"]);

/** Whether reactions are read, how many calls a day, and with which model. */
export type ReactionSettings = {
  enabled: boolean;
  dailyCap: number;
  model: ReactionModel;
};

/** Off until the human turns it on. */
export const DEFAULT_REACTION_SETTINGS: ReactionSettings = {
  enabled: false,
  dailyCap: 40,
  model: "haiku",
};

/** Most calls a day the cap may be set to. */
export const DAILY_CAP_MAX = 10_000;

/** The settings in `value`, with the default for a key it leaves out; throws on a value out of range. */
export function parseReactionSettings(value: unknown): ReactionSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("reaction settings must be an object");
  }
  const { enabled, dailyCap, model } = value as Record<string, unknown>;
  const d = DEFAULT_REACTION_SETTINGS;
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw new Error("'enabled' must be true or false");
  }
  if (
    dailyCap !== undefined &&
    (typeof dailyCap !== "number" ||
      !Number.isInteger(dailyCap) ||
      dailyCap < 1 ||
      dailyCap > DAILY_CAP_MAX)
  ) {
    throw new Error(
      `'dailyCap' must be a whole number from 1 to ${DAILY_CAP_MAX}`,
    );
  }
  if (
    model !== undefined &&
    !REACTION_MODELS.includes(model as ReactionModel)
  ) {
    throw new Error(`'model' must be one of ${REACTION_MODELS.join(", ")}`);
  }
  return {
    enabled: enabled ?? d.enabled,
    dailyCap: dailyCap ?? d.dailyCap,
    model: (model as ReactionModel | undefined) ?? d.model,
  };
}

/**
 * What became of one message read (ADR 0172): `no_candidate` made no call;
 * `unread` is a call whose answer was discarded or failed; `none` read no rating;
 * `rated` stored one; `kept` read one but an explicit rating was already there.
 */
export type ReadOutcome =
  | "no_candidate"
  | "unread"
  | "none"
  | "rated"
  | "kept"
  | "error";
