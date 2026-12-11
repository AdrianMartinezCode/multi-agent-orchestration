import type { ToolOutcome } from "../act.ts";
import type { Action, GateResult } from "../types.ts";
import type { ChainContext, ChainState } from "./types.ts";

/**
 * The effect of an allowed bus tool call: the `act.ts` branches, moved here
 * unchanged (ADR 0128). Features take their branches out of this file one by
 * one; phase 9 removes it.
 */
export function legacyExecute(
  action: Action,
  ctx: ChainContext,
  result: GateResult,
  state: Pick<ChainState, "team" | "facts">,
): ToolOutcome {
  const { spec, trigger } = ctx;
  const { team } = state;
  const via = team ? ` (team ${team})` : "";
  ctx.effects.push({ kind: action.kind });
  if (action.kind === "send_message") {
    ctx.outgoing.push({
      thread: trigger.thread,
      from: spec.id,
      to: action.to,
      kind: "tell",
      replyTo: trigger.id,
      body: action.body,
      hops: trigger.hops + 1,
      ...(team && { team }),
    });
    return {
      content: `sent to ${action.to}${via}`,
      decision: result,
    };
  }
  // The task tools are a feature (ADR 0137). `toAction` never builds Claude Code tool actions; they only come from the hook.
  return { content: `error: unsupported action '${action.kind}'` };
}
