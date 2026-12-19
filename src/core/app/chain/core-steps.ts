import { isFeatureAction, registry } from "../../../features/registry.ts";
import type { FeatureAction } from "../../../features/types.ts";
import type { GateInput } from "../../../ports/gate.ts";
import { resolveAction } from "../../domain/address.ts";
import { auditDetail } from "../../domain/gate.ts";
import type { Action, Envelope, GateResult } from "../../domain/types.ts";
import type { ToolOutcome } from "../act.ts";
import { type SettleDeps, settle } from "../approvals.ts";
import { runCapabilityTool } from "../capability-tool.ts";
import { runCodeTool } from "../code-tool.ts";
import { actingWorkspace } from "../task-guards.ts";
import { toAction } from "../tools.ts";
import type {
  BaseContext,
  ChainContext,
  ChainState,
  Interceptor,
} from "./types.ts";

const stop = (state: ChainState, error: string) => {
  state.outcome = { content: `error: ${error}` };
};

/** How approvals and audit name the call: its label, or the action's kind and arguments. */
function labelOf<C extends BaseContext>(state: ChainState<C>) {
  if (state.label) return state.label;
  const { kind, ...args } = state.action as NonNullable<ChainState["action"]>;
  return { action: kind, args };
}

/** Parse the call; `team:<id>` becomes the team's lead before any check looks at the target (ADR 0096). */
const resolve: Interceptor = {
  stage: "resolve",
  id: "core:resolve",
  core: true,
  async run(state, next) {
    const { call, ctx } = state;
    state.gateBase = { agent: ctx.spec.id, spec: ctx.spec, thread: ctx.thread };
    // The agent's code tools come before the bus tools (ADR 0082).
    const tool = ctx.tools?.get(call.name);
    if (tool) {
      state.action = { kind: "custom_tool", tool: tool.name, input: call.args };
      state.label = { action: `tool:${tool.name}`, args: call.args };
      state.handler = () => runCodeTool(tool, call, ctx);
      return next();
    }
    // Then the turn's capability tools, gated as Claude tools (ADR 0100).
    const session = ctx.capabilities;
    if (session?.has(call.name)) {
      state.action = { kind: "tool", tool: call.name, input: call.args };
      state.label = { action: `tool:${call.name}`, args: call.args };
      state.handler = () => runCapabilityTool(session, call);
      return next();
    }
    // Then a feature's tool, found by call name (ADR 0128).
    const feature = registry.tools.get(call.name);
    if (feature && feature.offered?.(ctx.spec) !== false) {
      const made = feature.toAction(call);
      if ("error" in made) return stop(state, made.error);
      state.action = made.action;
      return next();
    }
    const parsed = toAction(state.call);
    if ("error" in parsed) return stop(state, parsed.error);
    // A feature tool not offered to this agent still reaches the gate.
    if (isFeatureAction(parsed.action)) {
      state.action = parsed.action;
      return next();
    }
    const addressed = resolveAction(state.ctx.definitions, parsed.action);
    if ("error" in addressed) return stop(state, addressed.error);
    state.action = addressed.action;
    if (addressed.team) state.team = addressed.team;
    await next();
  },
};

/** A feature tool's checks, then the facts the gate sees (ADR 0128). */
const guards: Interceptor = {
  stage: "guards",
  id: "core:guards",
  core: true,
  async run(state, next) {
    const action = state.action as NonNullable<ChainState["action"]>;
    // Code and capability tools get no guards and no facts.
    if (action.kind === "custom_tool" || action.kind === "tool") return next();
    if (isFeatureAction(action)) return featureGuards(state, action, next);
    // A message to a plugin's agent needs the task's workspace (ADR 0164).
    if (action.kind === "send_message") {
      const { spec, trigger, approvals } = state.ctx;
      const workspace = actingWorkspace(approvals.store, trigger.thread, spec);
      if (workspace) state.facts = { workspace };
    }
    await next();
  },
};

/** A feature tool's own checks and gate facts, found by call name. */
async function featureGuards(
  state: ChainState,
  action: FeatureAction,
  next: () => Promise<void>,
) {
  const tool = registry.tools.get(state.call.name);
  let ready = action;
  if (tool?.prepare) {
    const prepared = tool.prepare(action, state.ctx);
    if ("error" in prepared) return stop(state, prepared.error);
    ready = prepared.action;
    if (prepared.team) state.team = prepared.team;
  }
  state.action = ready;
  const facts = tool?.facts?.(ready, state.ctx);
  if (facts) state.facts = facts;
  await next();
}

/**
 * Build the gate input now, so facts any `guards` step added reach the gate,
 * then ask the policy decision point (ADR 0128); any path.
 */
export const gate: Interceptor<BaseContext> = {
  stage: "gate",
  id: "core:gate",
  core: true,
  async run(state, next) {
    const { agent, ...rest } = state.gateBase as NonNullable<
      ChainState["gateBase"]
    >;
    const { action, facts, team } = state;
    const input: GateInput = {
      agent,
      action: action as NonNullable<ChainState["action"]>,
      ...rest,
      ...(facts && { task: facts }),
      ...(team && { team }),
    };
    state.input = input;
    state.gateResult = await state.ctx.gate(input);
    await next();
  },
};

/** A path whose calls an approval can settle: it has the store and a trigger. */
export type ApprovalContext = BaseContext & {
  approvals: SettleDeps;
  trigger: Envelope;
};

/** Record an `ask` or use a grant (ADR 0037). */
export const approvals: Interceptor<ApprovalContext> = {
  stage: "approvals",
  id: "core:approvals",
  core: true,
  async run(state, next) {
    const settled = settle(
      state.ctx.approvals,
      state.input as NonNullable<ChainState["input"]>,
      state.gateResult as NonNullable<ChainState["gateResult"]>,
      { ...labelOf(state), trigger: state.ctx.trigger },
    );
    state.result = settled.result;
    state.text = settled.text;
    await next();
  },
};

/** The effect of `send_message`: queue the envelope; the commit sends it. */
function sendMessage(
  action: Extract<Action, { kind: "send_message" }>,
  ctx: ChainContext,
  result: GateResult,
  team: string | undefined,
): ToolOutcome {
  const { spec, trigger } = ctx;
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
    content: `sent to ${action.to}${team ? ` (team ${team})` : ""}`,
    decision: result,
  };
}

/**
 * Applies the effect when allowed, or sets the deny outcome, then continues,
 * so later steps see `state.outcome` (ADR 0129). Audit ran before this.
 */
const execute: Interceptor = {
  stage: "execute",
  id: "core:execute",
  core: true,
  async run(state, next) {
    const result = state.result as NonNullable<ChainState["result"]>;
    if (result.decision !== "allow") {
      state.outcome = { content: state.text as string, decision: result };
    } else if (state.handler) {
      const kind = (state.action as NonNullable<ChainState["action"]>).kind;
      state.ctx.effects.push({ kind });
      state.outcome = { content: await state.handler(), decision: result };
    } else {
      const action = state.action as NonNullable<ChainState["action"]>;
      if (isFeatureAction(action)) {
        // Found by call name, as resolve found it (ADR 0128).
        const tool = registry.tools.get(state.call.name);
        if (!tool) return stop(state, `no feature tool ${state.call.name}`);
        state.ctx.effects.push({ kind: action.kind });
        const content = tool.execute(action, state.ctx, result, state);
        state.outcome = { content, decision: result };
      } else {
        state.ctx.effects.push({ kind: action.kind });
        state.outcome =
          action.kind === "send_message"
            ? sendMessage(action, state.ctx, result, state.team)
            : // Nothing builds another core action; this is a guard.
              { content: `error: unsupported action '${action.kind}'` };
      }
    }
    await next();
  },
};

/** One audit row per decided call, allow or not (ADR 0010); any path. */
export const audit: Interceptor<BaseContext> = {
  stage: "audit",
  id: "core:audit",
  core: true,
  async run(state, next) {
    const result = state.result as NonNullable<ChainState["result"]>;
    const { messageId } = state.ctx;
    state.ctx.audit({
      agent: state.ctx.agentId,
      ...labelOf(state),
      decision: result.decision,
      rule: result.rule,
      ...(messageId !== undefined && { messageId }),
      ...auditDetail(result),
    });
    await next();
  },
};

/** The core steps; `limits`, `budget` and `metrics` are empty slots for now. */
export const CORE_STEPS: Interceptor[] = [
  resolve,
  guards,
  gate,
  approvals,
  audit,
  execute,
];
