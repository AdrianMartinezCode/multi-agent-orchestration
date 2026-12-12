// What a workflow kind adds to the folder contract (ADR 0122): extra
// frontmatter keys, a check at load and a note in the router. Each kind is one
// file in this folder plus a line in `index.ts`. What a kind reads from the
// store (its page view, an open run's step) is its runtime, in
// core/app/workflows/kind-runtime.ts.

import type { Workflow } from "../workflow.ts";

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
};
