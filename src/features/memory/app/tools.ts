import type { ToolSpec } from "../../../core/domain/types.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import { type MemoryAction, type MemoryScope, runMemoryTool } from "./act.ts";

const scope = {
  type: "string",
  enum: ["role", "project"],
  description:
    "role: true in any project; project: only for the repo this turn works on",
};
const recallScope = {
  type: "string",
  enum: ["role", "project", "claude"],
  description:
    "role: true in any project; project: only for the repo this turn works on; claude: the human's Claude Code notes for this repo (read-only, only if your memory block lists them), topic is the note's file name",
};
const topic = {
  type: "string",
  description: "Topic name: lowercase words joined by '-', such as testing",
};

/** remember, recall and forget (ADR 0125). */
const SPECS: ToolSpec[] = [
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
      properties: { scope: recallScope, topic },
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

const asFeature = (action: MemoryAction) => action as unknown as FeatureAction;
const asMemory = (action: FeatureAction) => action as unknown as MemoryAction;

/** The tools as the registry lists them: every agent with memory has them. */
export const MEMORY_TOOLS: FeatureTool[] = SPECS.map((t) => ({
  name: t.name,
  kind: t.name,
  memory: true,
  description: t.description,
  inputSchema: t.parameters as Record<string, unknown>,
  toAction(call) {
    const made = toMemoryAction(call.name as MemoryAction["kind"], call.args);
    return "error" in made ? made : { action: asFeature(made.action) };
  },
  // `[remember | recall | forget, Scope]`: the gate sees the scope.
  term: (action) => {
    const a = asMemory(action);
    return [a.kind, a.scope];
  },
  // Effects outside the commit; a replayed turn finds the same text and adds nothing (ADR 0014, 0125).
  execute: (action, ctx) =>
    runMemoryTool(asMemory(action), {
      spec: ctx.spec,
      store: ctx.approvals.store,
      thread: ctx.trigger.thread,
      tag: ctx.trigger.id,
      memoryRoot: ctx.agent.memoryRoot,
    }),
}));

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Parses a remember, recall or forget call. */
export function toMemoryAction(
  name: "remember" | "recall" | "forget",
  args: Record<string, unknown>,
): { action: MemoryAction } | { error: string } {
  const { note, scope: s, topic: t, description, always } = args;
  if (s === "claude" && name !== "recall") {
    return { error: "the claude scope is read-only" };
  }
  if (name === "recall" && s === "claude") {
    if (!nonEmpty(t)) return { error: "recall needs a non-empty 'topic'" };
    return { action: { kind: "recall", scope: "claude", topic: t.trim() } };
  }
  if (s !== "role" && s !== "project") {
    return {
      error: `${name} needs 'scope': role or project${name === "recall" ? " or claude" : ""}`,
    };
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
