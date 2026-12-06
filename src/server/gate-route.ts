import type { Context } from "hono";
import { settle } from "../approvals.ts";
import type { EventBus } from "../events.ts";
import { describeDecision, type Gate, type GateInput } from "../gate.ts";
import type { Store } from "../store.ts";
import { threadContext } from "../thread-context.ts";
import { type OpenTurn, TASK_PREFIX, type TurnRegistry } from "../turns.ts";
import type { GateResult } from "../types.ts";
import { bearer } from "./auth.ts";

export type HookDeps = {
  store: Store;
  gate: Gate;
  events?: EventBus;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The PreToolUse reply: allow or deny, with the reason Claude sees. An `ask`
 * is a deny whose reason says to end the turn and wait (ADR 0037).
 */
function hookReply(result: GateResult, reason = describeDecision(result)) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: result.decision === "allow" ? "allow" : "deny",
      permissionDecisionReason: reason,
    },
  };
}

/** A PreToolUse call, from the HTTP hook's body or the SDK's hook input. */
export type ToolUse = {
  tool: string;
  input: Record<string, unknown>;
  /** The tool call's id; empty when unknown. */
  id: string;
  /** Set when a subagent made the call: its task id (ADR 0048). */
  subagent?: string;
};

/**
 * Decides one Claude Code tool call for an open turn and returns the
 * PreToolUse reply. Shared by `POST /gate` and the SDK runner's in-process
 * hook (ADR 0068). Every decision is audited at once: it already happened,
 * whether or not the turn later commits.
 */
export async function decideToolUse(
  deps: HookDeps,
  turn: OpenTurn,
  use: ToolUse,
) {
  const { tool, input, id, subagent } = use;
  // A subagent's call carries its task id (ADR 0048); it acts as this agent.
  const parent =
    subagent === undefined
      ? undefined
      : (turn.tasks.get(subagent) ?? `${TASK_PREFIX}${subagent}`);
  const tag = parent ? { parent } : {};
  const spec = turn.agent.load();
  const gateInput: GateInput = {
    agent: spec.id,
    action: { kind: "tool", tool, input },
    spec,
    workdir: turn.workdir,
    thread: threadContext(deps.store, turn.message),
  };
  const decided = await deps.gate(gateInput);
  // The agentbus tool gates and records its own action (send_message, remember);
  // recording the pass-through as well would show every send twice.
  if (decided.rule === "agentbus_tool/1") return hookReply(decided);
  const { result, text } = settle(deps, gateInput, decided, {
    action: `tool:${tool}`,
    args: input,
    trigger: turn.message,
  });
  deps.store.audit({
    agent: spec.id,
    action: `tool:${tool}`,
    args: input,
    decision: result.decision,
    rule: result.rule,
    messageId: turn.message.id,
  });
  turn.steps.push({
    kind: "tool_call",
    ...(id && { id }),
    ...tag,
    name: tool,
    args: input,
    result: text,
    decision: result,
  });
  deps.events?.emit({
    type: "tool_result",
    agent: spec.id,
    messageId: turn.message.id,
    call: { id, name: tool, args: input },
    result: text,
    decision: result,
    ...tag,
  });
  return hookReply(result, text);
}

/**
 * `POST /gate`: Claude Code's PreToolUse HTTP hook (ADR 0021). The per-turn token,
 * never the body, says which agent is acting.
 */
export async function gateHook(
  c: Context,
  deps: HookDeps & { turns: TurnRegistry },
) {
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
  return c.json(
    await decideToolUse(deps, turn, {
      tool: body.tool_name,
      input: body.tool_input,
      id: typeof body.tool_use_id === "string" ? body.tool_use_id : "",
      ...(typeof body.agent_id === "string" && { subagent: body.agent_id }),
    }),
  );
}
