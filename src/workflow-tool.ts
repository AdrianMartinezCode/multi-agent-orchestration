// `read_workflow(workflow, file?)` (ADR 0108): the router of a workflow the
// agent may read, or one of its files. The folder is reloaded on every call, so
// an edit shows at once. The gate has already allowed the path.
import { dirname } from "node:path";
import type { Action, AgentSpec } from "./types.ts";
import { workflowAt } from "./workflow-resolve.ts";
import { readWorkflowFile, renderRouter } from "./workflow-router.ts";

export function readWorkflowTool(
  spec: AgentSpec,
  action: Extract<Action, { kind: "read_workflow" }>,
): string {
  const root = action.workflow.split("/")[0];
  const def = spec.workflows?.find((w) => w.name === root);
  if (!def) return `error: no workflow '${action.workflow}'`;
  try {
    const wf = workflowAt(def, action.workflow, dirname(spec.dir));
    if (!wf) return `error: no workflow '${action.workflow}'`;
    return action.file === undefined
      ? renderRouter(wf, action.workflow)
      : readWorkflowFile(wf, action.file);
  } catch (err) {
    return `error: ${(err as Error).message}`;
  }
}
