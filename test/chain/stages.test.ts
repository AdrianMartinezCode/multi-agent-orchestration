// What a feature step sees at each stage (ADR 0129): audit before the effect,
// metrics after it, and a deny after the gate is a result, not a stop.
import { afterAll, expect, it } from "vitest";
import { CORE_STEPS } from "../../src/core/app/chain/core-steps.ts";
import { newEffectSink, runChain } from "../../src/core/app/chain/run.ts";
import type {
  ChainState,
  Interceptor,
  Stage,
} from "../../src/core/app/chain/types.ts";
import { ALLOW, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());

async function sendWith(step: Interceptor) {
  const { ctx, audit } = world.context(ALLOW);
  const effects = newEffectSink();
  const state: ChainState = {
    call: {
      id: "c1",
      name: "send_message",
      args: { to: "builder", body: "hi" },
    },
    ctx: {
      ...ctx,
      path: "native",
      effects,
      agentId: ctx.spec.id,
      messageId: ctx.trigger.id,
    },
  };
  await runChain([...CORE_STEPS, step], state);
  return { state, effects, audit, ctx };
}

const spy = (stage: Stage, seen: unknown[]): Interceptor => ({
  stage,
  id: `f-${stage}`,
  async run(state, next) {
    seen.push({
      outcome: state.outcome !== undefined,
      effects: state.ctx.effects.effects.length,
    });
    await next();
  },
});

it("a metrics step sees the outcome and the one effect", async () => {
  const seen: unknown[] = [];
  await sendWith(spy("metrics", seen));
  expect(seen).toEqual([{ outcome: true, effects: 1 }]);
});

it("an audit step sees no effect yet", async () => {
  const seen: unknown[] = [];
  await sendWith(spy("audit", seen));
  expect(seen).toEqual([{ outcome: false, effects: 0 }]);
});

it("facts a guards step adds reach the gate as `task`", async () => {
  const guards: Interceptor = {
    stage: "guards",
    id: "f-guards",
    async run(state, next) {
      state.facts = { depth: 3 };
      await next();
    },
  };
  const { state } = await sendWith(guards);
  expect(state.input?.task).toEqual({ depth: 3 });
  expect(state.input?.agent).toBe(state.ctx.spec.id);
});

it("a limits step denies by result: one deny audit row, no effect", async () => {
  const limits: Interceptor = {
    stage: "limits",
    id: "f-limits",
    async run(state, next) {
      state.result = { decision: "deny", rule: "limit/1" };
      state.text = "denied: over the limit";
      await next();
    },
  };
  const { state, effects, audit, ctx } = await sendWith(limits);
  expect(audit).toEqual([
    expect.objectContaining({ action: "send_message", decision: "deny" }),
  ]);
  expect(effects.effects).toEqual([]);
  expect(ctx.outgoing).toEqual([]);
  expect(state.outcome?.decision?.decision).toBe("deny");
});
