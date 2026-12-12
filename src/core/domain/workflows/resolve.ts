// Which folder a workflow name means (ADR 0108, 0110). An agent's name is its
// folder, else its team's, else the shared one; a team's name is the team's
// folder, else the shared one. `hasWorkflow` says whether a folder holds one.
import { join } from "node:path";
import { AgentConfigError } from "../agent-config/errors.ts";
import type { AgentId, TeamId } from "../types.ts";

export type WorkflowOwner =
  | { kind: "agent"; id: AgentId }
  | { kind: "team"; id: TeamId };

/** Where an owner keeps its workflows; `root` holds `agents/`, `teams/` and `workflows/`. */
export function workflowsDirOf(root: string, owner?: WorkflowOwner): string {
  if (!owner) return join(root, "workflows");
  return join(
    root,
    owner.kind === "agent" ? "agents" : "teams",
    owner.id,
    "workflows",
  );
}

/** The folder `name` means: the first of `owners` that has it, else the shared one. */
export function resolveWorkflow(
  root: string,
  owners: WorkflowOwner[],
  name: string,
  hasWorkflow: (dir: string) => boolean,
): { dir: string; owner: "agent" | "team" | "shared" } {
  for (const owner of owners) {
    const dir = join(workflowsDirOf(root, owner), name);
    if (hasWorkflow(dir)) return { dir, owner: owner.kind };
  }
  const shared = join(workflowsDirOf(root), name);
  if (hasWorkflow(shared)) return { dir: shared, owner: "shared" };
  const first = owners[0];
  throw new AgentConfigError(
    join(workflowsDirOf(root, first), name, "WORKFLOW.md"),
    "workflows",
    `workflow "${name}" is in none of ${owners.map((o) => `${o.kind}'s`).join(", ")} workflows/ nor the shared workflows/`,
  );
}
