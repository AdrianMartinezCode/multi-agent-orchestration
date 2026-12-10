import { dirname } from "node:path";
import { resolveAction } from "../address.ts";
import { type ApprovalDeps, settle } from "../approvals.ts";
import { runCapabilityTool } from "../capabilities/run-tool.ts";
import { runCodeTool } from "../code-tool.ts";
import { prepareFeedbackAction } from "../feedback/curate.ts";
import type { GateInput } from "../gate.ts";
import { taskFacts, withTaskWorkspace } from "../task-guards.ts";
import { taskActionError, taskRelation } from "../tasks.ts";
import { toAction } from "../tools.ts";
import type { Envelope } from "../types.ts";
import { legacyExecute } from "./legacy-execute.ts";
import type { BaseContext, ChainState, Interceptor } from "./types.ts";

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
    const parsed = toAction(state.call);
    if ("error" in parsed) return stop(state, parsed.error);
    const { spec } = state.ctx;
    const addressed = resolveAction(dirname(spec.dir), parsed.action);
    if ("error" in addressed) return stop(state, addressed.error);
    state.action = addressed.action;
    if (addressed.team) state.team = addressed.team;
    await next();
  },
};

/** Task, feedback and workspace checks, then the facts the gate sees (ADR 0067, 0090, 0126). */
const guards: Interceptor = {
  stage: "guards",
  id: "core:guards",
  core: true,
  async run(state, next) {
    const { ctx } = state;
    const { spec, trigger } = ctx;
    const store = ctx.approvals.store;
    let action = state.action as NonNullable<ChainState["action"]>;
    // Code and capability tools get no task guards and no facts.
    if (action.kind === "custom_tool" || action.kind === "tool") {
      state.input = busInput(state);
      return next();
    }
    const wrong = taskActionError(store, action, spec.id, trigger.thread);
    if (wrong) return stop(state, wrong);
    if (action.kind === "get_task" && !store.tasks.get(action.taskId)) {
      return stop(state, `no task ${action.taskId}`);
    }
    // A memory note names the agent its feedback rated (ADR 0126).
    if (action.kind === "feedback" || action.kind === "amend_memory") {
      const ready = prepareFeedbackAction(store, action, trigger.thread);
      if ("error" in ready) return stop(state, ready.error);
      action = ready.action;
    }
    if (action.kind === "create_task") {
      const ws = withTaskWorkspace(dirname(spec.dir), action);
      if ("error" in ws) return stop(state, ws.error);
      action = ws.action;
    }
    state.action = action;
    // Delegation guards (ADR 0067); tasks this turn already created count as open.
    // Whose task a cancel or read names, for the gate (ADR 0090).
    const facts =
      action.kind === "create_task"
        ? taskFacts(store, spec.id, trigger.thread)
        : action.kind === "cancel_task" ||
            action.kind === "get_task" ||
            action.kind === "reply_task"
          ? {
              relation: taskRelation(store, action.taskId, spec.id) ?? "other",
            }
          : undefined;
    if (facts && action.kind === "create_task") {
      facts.openTasks =
        (facts.openTasks ?? 0) +
        ctx.taskOps.filter((o) => o.op === "create").length;
    }
    if (facts) state.facts = facts;
    state.input = busInput(state);
    await next();
  },
};

/** What the gate sees of a bus tool call. */
function busInput(state: ChainState): GateInput {
  const { spec, thread } = state.ctx;
  const { action, facts, team } = state;
  return {
    agent: spec.id,
    action: action as NonNullable<ChainState["action"]>,
    spec,
    thread,
    ...(facts && { task: facts }),
    ...(team && { team }),
  };
}

/** Ask the policy decision point (ADR 0128) with the input the path built; any path. */
export const gate: Interceptor<BaseContext> = {
  stage: "gate",
  id: "core:gate",
  core: true,
  async run(state, next) {
    const input = state.input as NonNullable<ChainState["input"]>;
    state.gateResult = await state.ctx.gate(input);
    await next();
  },
};

/** A path whose calls an approval can settle: it has the store and a trigger. */
export type ApprovalContext = BaseContext & {
  approvals: ApprovalDeps;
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
      state.outcome = legacyExecute(action, state.ctx, result, state);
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
