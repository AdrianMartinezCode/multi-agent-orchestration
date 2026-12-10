import {
  type BaseContext,
  type ChainState,
  type EffectSink,
  type Interceptor,
  STAGES,
} from "./types.ts";

export { STAGES };

/** Stage order, then core before feature, then registration order. */
export function orderSteps<C extends BaseContext>(
  steps: Interceptor<C>[],
): Interceptor<C>[] {
  const rank = (s: Interceptor<C>) =>
    STAGES.indexOf(s.stage) * 2 + (s.core ? 0 : 1);
  return steps
    .map((step, i) => ({ step, i }))
    .sort((a, b) => rank(a.step) - rank(b.step) || a.i - b.i)
    .map(({ step }) => step);
}

/** Runs the steps in order; a step that does not call `next()` ends the chain. */
export async function runChain<C extends BaseContext>(
  steps: Interceptor<C>[],
  state: ChainState<C>,
): Promise<void> {
  const ordered = orderSteps(steps);
  const at = async (i: number): Promise<void> => {
    const step = ordered[i];
    if (step) await step.run(state, () => at(i + 1));
  };
  await at(0);
}

export function newEffectSink(): EffectSink {
  const effects: EffectSink["effects"] = [];
  return { effects, push: (e) => effects.push(e) };
}
