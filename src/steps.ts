import type { GateResult } from "./types.ts";

/**
 * One step of a turn, stored with it (ADR 0045): a model reply, or a tool call
 * with its gate decision and (when known) its result.
 */
export type TurnStep =
  | {
      kind: "model_call";
      round: number;
      /** The reply's text, if any. */
      text?: string;
      /** Names of the tools the reply called. */
      calls?: string[];
    }
  | {
      kind: "tool_call";
      name: string;
      args: Record<string, unknown>;
      /** What the agent got back. A Claude tool's own output is not seen, only the gate's answer. */
      result?: string;
      decision?: GateResult;
    };
