import { existsSync } from "node:fs";
import { join } from "node:path";
import { corePluginRoot } from "../../core/domain/plugin-root.ts";
import type { Definitions } from "../../ports/definitions.ts";
import { FsAgent, loadSpecs } from "./agents.ts";
import { teamSource } from "./teams.ts";
import { listWorkflows } from "./workflow-listing.ts";
import {
  loadWorkflow,
  readWorkflowFile,
  workflowAt,
  workflowSteps,
} from "./workflows.ts";

/** The definitions of the project whose agents are in `agentsDir`, read from its folders. */
export function fsDefinitions(agentsDir: string): Definitions {
  return {
    agentsDir,
    root: corePluginRoot(agentsDir),
    ...teamSource(agentsDir),
    hasAgent: (id) =>
      /^[\w-]+$/.test(id) && existsSync(join(agentsDir, id, "agent.md")),
    spec: (id) => {
      try {
        return new FsAgent({ dir: join(agentsDir, id) }).load();
      } catch {
        return null;
      }
    },
    specs: () => loadSpecs(agentsDir),
    workflows: () => listWorkflows(agentsDir),
    workflow: (dir) => loadWorkflow(dir, 1, agentsDir),
    workflowSteps: (dir) => workflowSteps(dir, agentsDir),
    workflowAt: (dir, path, root) => workflowAt({ dir }, path, root),
    workflowFile: (wf, file) => readWorkflowFile(wf, file),
  };
}
