// `read_workflow(workflow, file?)` (ADR 0108): the router of a workflow the
// agent may read, or one of its files. The folder is reloaded on every call, so
// an edit shows at once. The gate has already allowed the path.
import { join } from "node:path";
import type { AgentSpec } from "../../../core/domain/types.ts";
import { renderRouter } from "../../../core/domain/workflows/router.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";

/** A read of a workflow's router, or of one of its files. */
export type ReadWorkflow = {
  kind: "read_workflow";
  workflow: string;
  file?: string;
};

const asFeature = (action: ReadWorkflow) => action as unknown as FeatureAction;
const asRead = (action: FeatureAction) => action as unknown as ReadWorkflow;

const nonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

/** The router or file text, or `error: ...`. */
export function readWorkflow(
  definitions: Pick<Definitions, "root" | "workflowAt" | "workflowFile">,
  spec: AgentSpec,
  action: ReadWorkflow,
): string {
  const root = action.workflow.split("/")[0];
  const def = spec.workflows?.find((w) => w.name === root);
  if (!def) return `error: no workflow '${action.workflow}'`;
  try {
    const wf = definitions.workflowAt(
      def.dir,
      action.workflow,
      join(definitions.root.definitionsDir, "agents"),
    );
    if (!wf) return `error: no workflow '${action.workflow}'`;
    return action.file === undefined
      ? renderRouter(wf, action.workflow)
      : definitions.workflowFile(wf, action.file);
  } catch (err) {
    return `error: ${(err as Error).message}`;
  }
}

/** `read_workflow`: every agent has it; the gate allows only its own workflows. */
export const READ_WORKFLOW: FeatureTool = {
  name: "read_workflow",
  kind: "read_workflow",
  description:
    "Read a workflow you may use: without 'file' its router (files, sub-workflows, who does what); with 'file' one file of it.",
  inputSchema: {
    type: "object",
    properties: {
      workflow: {
        type: "string",
        description:
          "The workflow name, or a path of sub-workflow names such as dev-change/hotfix",
      },
      file: {
        type: "string",
        description: "A .md path from the router, relative to the workflow",
      },
    },
    required: ["workflow"],
  },
  toAction(call) {
    const { workflow, file } = call.args;
    if (!nonEmpty(workflow) || (file !== undefined && !nonEmpty(file))) {
      return {
        error:
          "read_workflow needs a non-empty string 'workflow' and, if given, a non-empty string 'file'",
      };
    }
    return {
      action: asFeature({
        kind: "read_workflow",
        workflow: workflow.trim().replace(/^\/+|\/+$/g, ""),
        ...(file !== undefined && { file: file.trim() }),
      }),
    };
  },
  term: (action) => ["read_workflow", asRead(action).workflow],
  execute: (action, ctx) =>
    readWorkflow(ctx.definitions, ctx.spec, asRead(action)),
};

export const WORKFLOWS_TOOLS: FeatureTool[] = [READ_WORKFLOW];
