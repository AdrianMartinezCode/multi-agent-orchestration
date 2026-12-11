import type { ToolSpec } from "../../types.ts";
import type { MemoryAction, MemoryScope } from "./act.ts";

const scope = {
  type: "string",
  enum: ["role", "project"],
  description:
    "role: true in any project; project: only for the repo this turn works on",
};
const topic = {
  type: "string",
  description: "Topic name: lowercase words joined by '-', such as testing",
};

/** remember, recall and forget (ADR 0125). */
export const MEMORY_TOOL_SPECS: ToolSpec[] = [
  {
    name: "remember",
    description:
      "Save one short note to a topic of your memory. Check the topics in your memory block first; a new topic needs a description.",
    parameters: {
      type: "object",
      properties: {
        note: { type: "string", description: "One short sentence" },
        scope,
        topic,
        description: {
          type: "string",
          description:
            "One line on what the topic is about; needed for a new topic, updates an existing one",
        },
        always: {
          type: "boolean",
          description:
            "Show the topic's notes on every turn instead of only its name",
        },
      },
      required: ["note", "scope", "topic"],
    },
  },
  {
    name: "recall",
    description: "Read the notes of one topic listed in your memory block.",
    parameters: {
      type: "object",
      properties: { scope, topic },
      required: ["scope", "topic"],
    },
  },
  {
    name: "forget",
    description:
      "Remove the one note of a topic that contains the given text, such as a wrong or stale note.",
    parameters: {
      type: "object",
      properties: {
        scope,
        topic,
        note: {
          type: "string",
          description: "Text of the note to remove (part of it is enough)",
        },
      },
      required: ["scope", "topic", "note"],
    },
  },
];

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Parses a remember, recall or forget call. */
export function toMemoryAction(
  name: "remember" | "recall" | "forget",
  args: Record<string, unknown>,
): { action: MemoryAction } | { error: string } {
  const { note, scope: s, topic: t, description, always } = args;
  if (s !== "role" && s !== "project") {
    return { error: `${name} needs 'scope': role or project` };
  }
  if (!nonEmpty(t)) return { error: `${name} needs a non-empty 'topic'` };
  const base = { scope: s as MemoryScope, topic: t.trim() };
  if (name === "recall") return { action: { kind: "recall", ...base } };
  if (!nonEmpty(note)) return { error: `${name} needs a non-empty 'note'` };
  if (name === "forget") return { action: { kind: "forget", ...base, note } };
  if (description !== undefined && !nonEmpty(description)) {
    return { error: "remember's 'description' must be a non-empty string" };
  }
  if (always !== undefined && typeof always !== "boolean") {
    return { error: "remember's 'always' must be a boolean" };
  }
  return {
    action: {
      kind: "remember",
      ...base,
      note,
      ...(description !== undefined && { description: description.trim() }),
      ...(always !== undefined && { always }),
    },
  };
}
