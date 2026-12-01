import type { Action, ToolCall, ToolSpec } from "./types.ts";

/** The two tools every native agent has in iteration 1. */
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
];

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** Turns a model tool call into an `Action`, or explains why it cannot. */
export function toAction(
  call: ToolCall,
): { action: Action } | { error: string } {
  const { to, body, note } = call.args;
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
    default:
      return { error: `unknown tool '${call.name}'` };
  }
}
