// What a workflow kind adds to the folder contract (ADR 0122): extra
// frontmatter keys, a check at load, a note in the router, and extra data for
// the page. Each kind is one file in this folder plus a line in `index.ts`.

import type { PlanRepos } from "../../../../features/plans/ports/store.ts";
import type { Repositories } from "../../../../ports/store/store.ts";
import type { Task } from "../../../../ports/store/task.ts";
import type { WorkflowRunView } from "../../../app/queries/workflow-runs.ts";
import type { Workflow } from "../workflow.ts";

/** Where an open run is, for the step chip: `verify 2/3`, `build 3/5`. */
export type KindRunStep = { step: string; stepIndex: number; steps: number };

/** What a kind's `view` may read to describe the workflow and its runs. */
export type KindViewContext = {
  agentsDir: string;
  store: Pick<Repositories, "tasks"> & PlanRepos;
  /** The workflow's runs as `GET /api/workflows/:name` lists them. */
  runs: WorkflowRunView[];
};

export type WorkflowKindDef = {
  /** Keys `WORKFLOW.md` may carry for this kind, beyond `name`, `description`, `kind`. */
  rootKeys: readonly string[];
  /** Keys the kind's other files may carry, beyond the common ones. */
  fileKeys: readonly string[];
  /**
   * Checks the loaded workflow: its `settings` (the extra root keys) and each
   * file's `extra`. Throws an AgentConfigError naming file and field.
   */
  check?(wf: Workflow): void;
  /** Lines added to the router after the files: how to run this kind. */
  routerNote?(wf: Workflow): string | undefined;
  /** Extra data for the page, `kindView` in `GET /api/workflows/:name`. */
  view?(wf: Workflow, ctx: KindViewContext): unknown;
  /**
   * The step an open run task is at, in place of the root-file rule of ADR
   * 0115; undefined means no step. Called only for open tasks.
   */
  runStep?(
    wf: Workflow,
    task: Task,
    store: Pick<Repositories, "tasks"> & PlanRepos,
  ): KindRunStep | undefined;
};
