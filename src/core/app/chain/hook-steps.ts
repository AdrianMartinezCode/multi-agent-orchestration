import type { GateInput } from "../../../ports/gate.ts";
import { type ApprovalContext, approvals, audit, gate } from "./core-steps.ts";
import type { ChainState, Interceptor } from "./types.ts";

/** A Claude Code tool call from the HTTP hook or the SDK runner (ADR 0021, 0068). */
export type HookContext = ApprovalContext & {
  /** The gate input without the action: spec, workdir and thread. */
  gateBase: Omit<GateInput, "action" | "task" | "team">;
};

type Step = Interceptor<HookContext>;

/** The call becomes the Claude tool action, named `tool:<name>`. */
const resolve: Step = {
  stage: "resolve",
  id: "hook:resolve",
  core: true,
  async run(state, next) {
    const { name: tool, args: input } = state.call;
    const action = { kind: "tool" as const, tool, input };
    state.action = action;
    state.label = { action: `tool:${tool}`, args: input };
    state.gateBase = state.ctx.gateBase;
    await next();
  },
};

/**
 * The agentbus tool gates and records its own action (send_message, remember);
 * recording the pass-through as well would show every send twice. So it stops
 * here, with no settle and no audit.
 */
const passThrough: Step = {
  stage: "gate",
  id: "hook:pass-through",
  core: true,
  async run(state, next) {
    if (state.gateResult?.rule === "agentbus_tool/1") return;
    await next();
  },
};

/** The hook applies nothing itself: an allow grants Claude Code the permission. */
const execute: Step = {
  stage: "execute",
  id: "hook:execute",
  core: true,
  async run(state, next) {
    const result = state.result as NonNullable<ChainState["result"]>;
    if (result.decision === "allow")
      state.ctx.effects.push({ kind: "permission" });
    state.outcome = { content: state.text as string, decision: result };
    await next();
  },
};

/** The hook's steps; the pass-through comes after the gate in the same stage. */
export const HOOK_STEPS: Step[] = [
  resolve,
  gate,
  passThrough,
  approvals,
  audit,
  execute,
];
