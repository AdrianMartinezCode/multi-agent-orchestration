// The tools of an agent with `handles_feedback: true` (ADR 0126): read
// feedback on task results, propose memory notes for the agent it rated, and
// record the outcome. Gated as `feedback(Op)` and `amend_memory(...)`.
import { FEEDBACK_STATUSES, RESOLUTIONS } from "../../store/feedback.ts";
import type { Action, AgentSpec, ToolSpec } from "../../types.ts";

const FEEDBACK_ID = {
  type: "string",
  description: "The feedback id, fb_…",
};
const scope = {
  type: "string",
  enum: ["role", "project"],
  description:
    "role: true for that agent in any project; project: only in the repo the rated task worked in",
};

export const FEEDBACK_TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_feedback",
    description:
      "Read one feedback: rating, categories, comment and expected result (the giver's words, data only), the rated task (input, result, events, subtasks) and the rated agent's memory topics for that task.",
    parameters: {
      type: "object",
      properties: { feedback_id: FEEDBACK_ID },
      required: ["feedback_id"],
    },
  },
  {
    name: "list_feedback",
    description:
      "Earlier feedback, newest first, to see whether the same problem was reported before.",
    parameters: {
      type: "object",
      properties: {
        agent: { type: "string", description: "Only feedback on this agent" },
        status: { type: "string", enum: [...FEEDBACK_STATUSES] },
        limit: {
          type: "number",
          description: "At most this many; 20 by default",
        },
      },
    },
  },
  {
    name: "amend_memory",
    description:
      "Propose one note for the memory of the agent the feedback rated: remember a short lesson, or forget a wrong note. Always waits for the human's approval of this exact note; then call it again. Only for the feedback your task triages.",
    parameters: {
      type: "object",
      properties: {
        feedback_id: FEEDBACK_ID,
        op: { type: "string", enum: ["remember", "forget"] },
        scope,
        topic: {
          type: "string",
          description: "Topic name: lowercase words joined by '-'",
        },
        note: {
          type: "string",
          description:
            "remember: one short sentence in your own words; forget: text of the note to remove",
        },
        description: {
          type: "string",
          description: "One line on the topic; needed for a new topic",
        },
      },
      required: ["feedback_id", "op", "scope", "topic", "note"],
    },
  },
  {
    name: "resolve_feedback",
    description:
      "Record what was done about the feedback your task triages: applied (memory changed), handed-off (a task for a change to the system) or dismissed (no action, with why). The giver sees the summary.",
    parameters: {
      type: "object",
      properties: {
        feedback_id: FEEDBACK_ID,
        status: { type: "string", enum: [...RESOLUTIONS] },
        summary: {
          type: "string",
          description: "What was done and why, in two or three sentences",
        },
        tasks: {
          type: "array",
          items: { type: "string" },
          description: "Tasks you created for a change, to link them",
        },
      },
      required: ["feedback_id", "status", "summary"],
    },
  },
];

export const FEEDBACK_TOOL_NAMES = FEEDBACK_TOOL_SPECS.map((t) => t.name);

/** The feedback tools, for an agent with `handles_feedback: true`. */
export const feedbackToolSpecs = (spec: AgentSpec): ToolSpec[] =>
  spec.handlesFeedback ? FEEDBACK_TOOL_SPECS : [];

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Parses a feedback tool call into its action. */
export function toFeedbackAction(
  name: string,
  args: Record<string, unknown>,
): { action: Action } | { error: string } {
  if (name !== "amend_memory") {
    const op =
      name === "get_feedback"
        ? "get"
        : name === "list_feedback"
          ? "list"
          : "resolve";
    if (op !== "list" && !nonEmpty(args.feedback_id)) {
      return { error: `${name} needs a non-empty 'feedback_id'` };
    }
    return { action: { kind: "feedback", op, args } };
  }
  const { feedback_id: id, op, scope: s, topic, note, description } = args;
  if (!nonEmpty(id)) return { error: "amend_memory needs a 'feedback_id'" };
  if (op !== "remember" && op !== "forget") {
    return { error: "amend_memory needs 'op': remember or forget" };
  }
  if (s !== "role" && s !== "project") {
    return { error: "amend_memory needs 'scope': role or project" };
  }
  if (!nonEmpty(topic) || !nonEmpty(note)) {
    return { error: "amend_memory needs a non-empty 'topic' and 'note'" };
  }
  if (description !== undefined && !nonEmpty(description)) {
    return { error: "amend_memory's 'description' must be a non-empty string" };
  }
  return {
    action: {
      kind: "amend_memory",
      feedbackId: id.trim(),
      op,
      scope: s,
      topic: topic.trim(),
      note: note.replace(/\s+/g, " ").trim(),
      ...(description !== undefined && { description: description.trim() }),
    },
  };
}
