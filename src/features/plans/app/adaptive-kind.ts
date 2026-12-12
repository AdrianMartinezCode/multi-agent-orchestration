// What the adaptive workflow kind (ADR 0120, 0122) reads from the store: the
// page's view of its library and plans, and an open run's step chip. The kind's
// keys, check and router note stay in core/domain/workflows/kinds/adaptive.ts;
// this feature registers the runtime through its `workflowKinds` slot.

import type { KindRuntime } from "../../../core/app/workflows/kind-runtime.ts";
import { readAdaptive } from "../../../core/domain/workflows/adaptive-settings.ts";
import { type AdaptiveKindView, planView } from "./plan-view.ts";

export const adaptiveRuntime: KindRuntime = {
  view(wf, ctx): AdaptiveKindView | undefined {
    const { plans } = ctx.store;
    if (!plans) return undefined;
    const st = readAdaptive(wf);
    const { library, ...settings } = st;
    return {
      settings,
      library,
      plans: plans
        .byWorkflow(wf.name)
        .map((p) => planView(p, st, ctx.store.tasks)),
    };
  },
  // An open run's chip: the first step that runs now, and how far the plan is.
  runStep(wf, task, store) {
    const plan = store.plans?.get(task.id);
    if (!plan) return undefined;
    const v = planView(plan, readAdaptive(wf), store.tasks);
    const step = v.current[0];
    if (step === undefined || v.total === 0) return undefined;
    return {
      step,
      stepIndex: Math.min(v.done + 1, v.total),
      steps: v.total,
    };
  },
};
