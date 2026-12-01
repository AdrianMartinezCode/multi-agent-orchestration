import type { Context } from "hono";
import type { EventBus } from "../events.ts";
import { describeDecision, type Gate } from "../gate.ts";
import type { Store } from "../store.ts";
import { threadContext } from "../thread-context.ts";
import type { TurnRegistry } from "../turns.ts";
import type { GateResult } from "../types.ts";
import { bearer } from "./auth.ts";

export const ASK_REASON = "needs approval (approvals arrive in iteration 5)";

type HookDeps = {
  store: Store;
  gate: Gate;
  turns: TurnRegistry;
  events: EventBus;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The PreToolUse reply: allow or deny, with the reason Claude sees. */
function hookReply(result: GateResult) {
  const allow = result.decision === "allow";
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: allow ? "allow" : "deny",
      permissionDecisionReason:
        result.decision === "ask" ? ASK_REASON : describeDecision(result),
    },
  };
}

/**
 * `POST /gate`: Claude Code's PreToolUse HTTP hook (ADR 0021). The per-turn token,
 * never the body, says which agent is acting. Every decision is audited at once:
 * it already happened, whether or not the turn later commits.
 */
export async function gateHook(c: Context, deps: HookDeps) {
  const turn = deps.turns.get(bearer(c));
  if (!turn) return c.json({ error: "missing or bad turn token" }, 401);

  const body = await c.req.json().catch(() => null);
  if (
    !isRecord(body) ||
    typeof body.tool_name !== "string" ||
    !isRecord(body.tool_input)
  ) {
    return c.json(
      { error: "expected a PreToolUse body with tool_name and tool_input" },
      400,
    );
  }
  const tool = body.tool_name;
  const input = body.tool_input;
  const spec = turn.agent.load();
  const result = await deps.gate({
    agent: spec.id,
    action: { kind: "tool", tool, input },
    spec,
    workdir: turn.workdir,
    thread: threadContext(deps.store, turn.message),
  });
  // The agentbus tool gates and records its own action (send_message, remember);
  // recording the pass-through as well would show every send twice.
  if (result.rule === "agentbus_tool/1") return c.json(hookReply(result));
  deps.store.audit({
    agent: spec.id,
    action: `tool:${tool}`,
    args: input,
    decision: result.decision,
    rule: result.rule,
    messageId: turn.message.id,
  });
  deps.events.emit({
    type: "tool_result",
    agent: spec.id,
    call: {
      id: typeof body.tool_use_id === "string" ? body.tool_use_id : "",
      name: tool,
      args: input,
    },
    result: describeDecision(result),
    decision: result,
  });
  return c.json(hookReply(result));
}
