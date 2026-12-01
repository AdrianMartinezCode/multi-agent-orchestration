import type { GateResult } from "./types.ts";

/**
 * One step of a turn, stored with it (ADR 0045): a model reply, or a tool call
 * with its gate decision and (when known) its result.
 */
export type TurnStep =
  | {
      kind: "model_call";
      /** Counted per agent, and per subagent for a subagent's replies. */
      round: number;
      /** For a subagent's reply: the id of the subagent tool call that started it (ADR 0048). */
      parent?: string;
      /** The reply's text, if any. */
      text?: string;
      /** Names of the tools the reply called. */
      calls?: string[];
    }
  | {
      kind: "tool_call";
      /** The tool call's id, when the caller gives one (Claude's `tool_use_id`). */
      id?: string;
      /** For a subagent's tool call: the id of the subagent tool call that started it. */
      parent?: string;
      name: string;
      args: Record<string, unknown>;
      /** What the agent got back. A Claude tool's own output is not seen, only the gate's answer. */
      result?: string;
      decision?: GateResult;
    };
