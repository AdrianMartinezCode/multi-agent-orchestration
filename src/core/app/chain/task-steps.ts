import type { TaskFacts } from "../../../ports/gate.ts";
import { describeDecision } from "../../domain/gate.ts";
import type { Action, TeamId } from "../../domain/types.ts";
import { audit, gate } from "./core-steps.ts";
import type { BaseContext, ChainState, Interceptor } from "./types.ts";

/** A task action from a caller outside a turn: the external MCP or HTTP task API (ADR 0066, 0070). */
export type TaskContext = BaseContext & {
  action: Action;
  facts?: TaskFacts;
  team?: TeamId;
  /** Applies the action; called only when allowed. */
  effect: () => void;
};

type Step = Interceptor<TaskContext>;

/** The service already checked and resolved the action; the gate sees it as the caller's. */
const resolve: Step = {
  stage: "resolve",
  id: "task:resolve",
  core: true,
  async run(state, next) {
    const { action, facts, team, agentId } = state.ctx;
    state.action = action;
    if (facts) state.facts = facts;
    if (team) state.team = team;
    state.gateBase = { agent: agentId };
    await next();
  },
};

/** The task API has no approvals: the gate's answer is the decision. */
const decide: Step = {
  stage: "approvals",
  id: "task:decide",
  core: true,
  async run(state, next) {
    const result = state.gateResult as NonNullable<ChainState["gateResult"]>;
    state.result = result;
    state.text = describeDecision(result);
    await next();
  },
};

/** Applies the action when allowed. */
const execute: Step = {
  stage: "execute",
  id: "task:execute",
  core: true,
  async run(state, next) {
    const result = state.result as NonNullable<ChainState["result"]>;
    if (result.decision === "allow") {
      state.ctx.effects.push({ kind: state.ctx.action.kind });
      state.ctx.effect();
    }
    state.outcome = { content: state.text as string, decision: result };
    await next();
  },
};

/** Built on use: core-steps may still be loading when this module is (the registry's import cycle). */
export const taskSteps = (): Step[] => [resolve, gate, decide, audit, execute];
