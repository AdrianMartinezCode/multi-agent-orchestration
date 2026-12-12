// What a workflow kind reads from the store (ADR 0122, 0123): extra data for
// the page and the step an open run is at. Core has the verification loop's;
// a feature adds its kinds' through its `workflowKinds` slot (the plans
// feature, the adaptive kind).

import { registry } from "../../../features/registry.ts";
import type {
  FeatureRepositories,
  Repositories,
} from "../../../ports/store/store.ts";
import type { Task } from "../../../ports/store/task.ts";
import type { Workflow } from "../../domain/workflows/workflow.ts";
import type { WorkflowRunView } from "../queries/workflow-runs.ts";
import { verificationLoopRuntime } from "./verification-loop.ts";

/** Where an open run is, for the step chip: `verify 2/3`, `build 3/5`. */
export type KindRunStep = { step: string; stepIndex: number; steps: number };

/** The repositories a kind's runtime may read: tasks and the features' own. */
export type KindStore = Pick<Repositories, "tasks"> &
  Partial<FeatureRepositories>;

/** What a kind's `view` may read to describe the workflow and its runs. */
export type KindViewContext = {
  agentsDir: string;
  store: KindStore;
  /** The workflow's runs as `GET /api/workflows/:name` lists them. */
  runs: WorkflowRunView[];
};

export type KindRuntime = {
  /** Extra data for the page, `kindView` in `GET /api/workflows/:name`. */
  view?(wf: Workflow, ctx: KindViewContext): unknown;
  /**
   * The step an open run task is at, in place of the root-file rule of ADR
   * 0115; undefined means no step. Called only for open tasks.
   */
  runStep?(wf: Workflow, task: Task, store: KindStore): KindRunStep | undefined;
};

const CORE: Record<string, KindRuntime> = {
  "verification-loop": verificationLoopRuntime,
};

/** The runtime of `kind`: core's, else the one a feature registers; undefined when it has none. */
export function kindRuntime(kind: string): KindRuntime | undefined {
  return CORE[kind] ?? registry.workflowKinds.get(kind);
}
