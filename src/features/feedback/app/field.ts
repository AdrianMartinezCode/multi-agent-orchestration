import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Fact, FieldSpec } from "../../types.ts";

/** Gets the feedback tools and may propose memory notes for other agents (ADR 0126). */
export const HANDLES_FEEDBACK: FieldSpec = {
  key: "handles_feedback",
  type: "boolean",
  specKey: "handlesFeedback",
};

/** A spec with the key this feature sets. */
export type FeedbackSpec = AgentSpec & { handlesFeedback?: boolean };

/** Whether the agent has `handles_feedback: true`. */
export const handlesFeedback = (spec: AgentSpec): boolean =>
  (spec as FeedbackSpec).handlesFeedback === true;

/** `handles_feedback(Agent)` for an agent with the key set to true. */
export const feedbackFacts = (spec: AgentSpec): Fact[] =>
  handlesFeedback(spec) ? [{ name: "handles_feedback", args: [spec.id] }] : [];
