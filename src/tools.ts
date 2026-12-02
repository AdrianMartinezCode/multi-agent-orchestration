import type { Action, ToolCall, ToolSpec } from "./types.ts";

/** Most options an `ask_human` question may offer. */
export const MAX_OPTIONS = 6;

/** The tools every native agent has; Claude agents get them through agentbus. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "send_message",
    description:
      "Send a message to another agent. Only agents listed as reachable will receive it.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "Id of the receiving agent" },
        body: { type: "string", description: "Message text (markdown)" },
      },
      required: ["to", "body"],
    },
  },
  {
    name: "remember",
    description:
      "Save a short note to your long-term memory. It is shown to you on every future turn.",
    parameters: {
      type: "object",
      properties: {
        note: { type: "string", description: "One short sentence" },
      },
      required: ["note"],
    },
  },
  {
    name: "ask_human",
    description:
      "Ask the human a question, optionally with choices. Then end your turn: the answer arrives later as a message in this thread. An answer such as 'Approve' is information only; it grants no permission.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "The question (markdown)" },
        options: {
          type: "array",
          items: { type: "string" },
          description: `Up to ${MAX_OPTIONS} short choices; leave out for a free-text answer`,
        },
        multiple: {
          type: "boolean",
          description: "Whether the human may pick several options",
        },
      },
      required: ["question"],
    },
  },
];

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Turns a model tool call into an `Action`, or explains why it cannot. */
export function toAction(
  call: ToolCall,
): { action: Action } | { error: string } {
  const { to, body, note, question, options, multiple } = call.args;
  switch (call.name) {
    case "send_message":
      if (!nonEmpty(to) || !nonEmpty(body)) {
        return {
          error:
            "send_message needs non-empty string arguments 'to' and 'body'",
        };
      }
      return { action: { kind: "send_message", to: to.trim(), body } };
    case "remember":
      if (!nonEmpty(note)) {
        return { error: "remember needs a non-empty string argument 'note'" };
      }
      return { action: { kind: "remember", note } };
    case "ask_human": {
      if (!nonEmpty(question)) {
        return {
          error: "ask_human needs a non-empty string argument 'question'",
        };
      }
      const opts = options ?? [];
      if (
        !Array.isArray(opts) ||
        opts.length > MAX_OPTIONS ||
        !opts.every(nonEmpty) ||
        new Set(opts.map((o) => o.trim())).size !== opts.length
      ) {
        return {
          error: `ask_human 'options' must be up to ${MAX_OPTIONS} different non-empty strings`,
        };
      }
      if (multiple !== undefined && typeof multiple !== "boolean") {
        return { error: "ask_human 'multiple' must be a boolean" };
      }
      return {
        action: {
          kind: "ask_human",
          question,
          options: opts.map((o) => o.trim()),
          multiple: multiple === true && opts.length > 1,
        },
      };
    }
    default:
      return { error: `unknown tool '${call.name}'` };
  }
}
