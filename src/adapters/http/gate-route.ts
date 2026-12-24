import type { Context } from "hono";
import type { ActionKey, ApprovalPorts } from "../../core/app/approvals.ts";
import {
  HOOK_STEPS,
  type HookContext,
} from "../../core/app/chain/hook-steps.ts";
import { newEffectSink, runChain } from "../../core/app/chain/run.ts";
import type {
  ChainState,
  EffectSink,
  ToolPath,
} from "../../core/app/chain/types.ts";
import { threadContext } from "../../core/app/thread-context.ts";
import {
  type OpenTurn,
  TASK_PREFIX,
  type TurnRegistry,
} from "../../core/app/turns.ts";
import { describeDecision, stepDecision } from "../../core/domain/gate.ts";
import type { GateResult } from "../../core/domain/types.ts";
import { registry } from "../../features/registry.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate } from "../../ports/gate.ts";
import type { AuditLog } from "../../ports/store/audit.ts";
import type { ThreadQueries } from "../../ports/store/thread.ts";
import { bearer } from "./auth.ts";

export type HookDeps = {
  store: AuditLog &
    ApprovalPorts &
    Pick<ThreadQueries, "threadTurns" | "threadTainted">;
  gate: Gate;
  actionKey: ActionKey;
  events?: EventPublisher;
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
 * hook (ADR 0068), on the tool-call chain (ADR 0128). Every decision is
 * audited at once: it already happened, whether or not the turn later commits.
 */
export async function decideToolUse(
  deps: HookDeps,
  turn: OpenTurn,
  use: ToolUse,
  path: ToolPath = "hook",
  /** Records the permissions granted; tests pass one (ADR 0128). */
  effects: EffectSink = newEffectSink(),
) {
  const { tool, input, id, subagent } = use;
  // A subagent's call carries its task id (ADR 0048); it acts as this agent.
  const parent =
    subagent === undefined
      ? undefined
      : (turn.tasks.get(subagent) ?? `${TASK_PREFIX}${subagent}`);
  const tag = parent ? { parent } : {};
  const spec = turn.agent.load();
  const state: ChainState<HookContext> = {
    call: { id, name: tool, args: input },
    ctx: {
      path,
      effects,
      gate: deps.gate,
      audit: (entry) => deps.store.audit(entry),
      agentId: spec.id,
      messageId: turn.message.id,
      approvals: deps,
      trigger: turn.message,
      gateBase: {
        agent: spec.id,
        spec,
        workdir: turn.workdir,
        thread: threadContext(deps.store, turn.message),
      },
    },
  };
  await runChain<HookContext>([...HOOK_STEPS, ...registry.interceptors], state);
  const { result, text } = state;
  // The agentbus tool's pass-through stopped after the gate (hook-steps.ts).
  if (!result || text === undefined) {
    return hookReply(state.gateResult as GateResult);
  }
  turn.steps.push({
    kind: "tool_call",
    ...(id && { id }),
    ...tag,
    name: tool,
    args: input,
    result: text,
    decision: stepDecision(result),
  });
  deps.events?.emit({
    type: "tool_result",
    agent: spec.id,
    messageId: turn.message.id,
    call: { id, name: tool, args: input },
    result: text,
    decision: stepDecision(result),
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
