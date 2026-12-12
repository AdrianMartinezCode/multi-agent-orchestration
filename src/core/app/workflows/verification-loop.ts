// What a verification-loop workflow reads from the store (ADR 0119): the
// page's view of its runs and an open run's step chip. Its keys, check and
// router note are core/domain/workflows/kinds/verification-loop.ts.

import type { Repositories } from "../../../ports/store/store.ts";
import type { Task } from "../../../ports/store/task.ts";
import {
  type LoopFile,
  type LoopSettings,
  loopFiles,
  loopSettings,
} from "../../domain/workflows/kinds/verification-loop.ts";
import type { Workflow } from "../../domain/workflows/workflow.ts";
import {
  type LoopRunView,
  loopIterations,
  loopPhase,
  loopRuns,
} from "../queries/verification-loop-runs.ts";
import type {
  KindRunStep,
  KindRuntime,
  KindViewContext,
} from "./kind-runtime.ts";

/** `kindView` of a verification-loop workflow in `GET /api/workflows/:name`. */
export type VerificationLoopView = {
  settings: LoopSettings;
  maker: LoopFile;
  verifiers: LoopFile[];
  runs: LoopRunView[];
};

function view(wf: Workflow, ctx: KindViewContext): VerificationLoopView {
  const settings = loopSettings(wf);
  const files = loopFiles(wf);
  return {
    settings,
    ...files,
    runs: loopRuns(ctx.runs, ctx.store.tasks, files, settings),
  };
}

/** An open run's step chip: `verify 2/3` (the iteration of the cap). */
function runStep(
  wf: Workflow,
  task: Task,
  store: Pick<Repositories, "tasks">,
): KindRunStep | undefined {
  const iterations = loopIterations(
    store.tasks.children(task.id),
    loopFiles(wf),
  );
  const at = loopPhase(iterations);
  if (!at) return undefined;
  return {
    step: at.phase,
    stepIndex: at.n,
    steps: loopSettings(wf).maxIterations,
  };
}

export const verificationLoopRuntime: KindRuntime = { view, runStep };
