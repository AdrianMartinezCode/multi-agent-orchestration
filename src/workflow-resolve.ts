// Which folder a workflow name means, and the workflows one agent may read
// (ADR 0108, 0110). An agent's name is its folder, else its team's, else the
// shared one; a team's name is the team's folder, else the shared one.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
  AgentId,
  TeamId,
  TeamRole,
  WorkflowDef,
} from "./core/domain/types.ts";
import { AgentConfigError } from "./frontmatter.ts";
import { findSub, loadWorkflow, type Workflow } from "./workflow-load.ts";
import { workflowBlock } from "./workflow-router.ts";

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
): { dir: string; owner: "agent" | "team" | "shared" } {
  for (const owner of owners) {
    const dir = join(workflowsDirOf(root, owner), name);
    if (existsSync(join(dir, "WORKFLOW.md"))) return { dir, owner: owner.kind };
  }
  const shared = join(workflowsDirOf(root), name);
  if (existsSync(join(shared, "WORKFLOW.md"))) {
    return { dir: shared, owner: "shared" };
  }
  const first = owners[0];
  throw new AgentConfigError(
    join(workflowsDirOf(root, first), name, "WORKFLOW.md"),
    "workflows",
    `workflow "${name}" is in none of ${owners.map((o) => `${o.kind}'s`).join(", ")} workflows/ nor the shared workflows/`,
  );
}

/** The workflow `path` (`dev-change/hotfix`) in the folder of its root, or undefined. */
export function workflowAt(
  def: Pick<WorkflowDef, "dir">,
  path: string,
  agentsDir?: string,
): Workflow | undefined {
  return findSub(loadWorkflow(def.dir, 1, agentsDir), path.split("/").slice(1));
}

/**
 * The workflows `agentId` may read and the prompt block for them. Its own names
 * and its team's are readable (the team's for every member); the prompt lists
 * its own, and the team's only for the lead. A bad folder throws.
 */
export function workflowFields(
  root: string,
  agentId: AgentId,
  own: string[],
  team?: { id: TeamId; role: TeamRole; workflowNames: string[] },
): { workflows: WorkflowDef[]; workflowContext?: string } {
  const agentsDir = join(root, "agents");
  const agentOwner: WorkflowOwner = { kind: "agent", id: agentId };
  const teamOwner: WorkflowOwner | undefined = team && {
    kind: "team",
    id: team.id,
  };
  const wanted: {
    owners: WorkflowOwner[];
    name: string;
    inPrompt: boolean;
  }[] = [
    ...own.map((name) => ({
      owners: teamOwner ? [agentOwner, teamOwner] : [agentOwner],
      name,
      inPrompt: true,
    })),
    ...(team?.workflowNames ?? []).map((name) => ({
      owners: teamOwner ? [teamOwner] : [],
      name,
      inPrompt: team?.role === "lead",
    })),
  ];
  const seen = new Set<string>();
  const workflows: WorkflowDef[] = [];
  for (const { owners, name, inPrompt } of wanted) {
    if (seen.has(name)) continue;
    seen.add(name);
    const found = resolveWorkflow(root, owners, name);
    const wf = loadWorkflow(found.dir, 1, agentsDir);
    workflows.push({
      name,
      description: wf.description,
      dir: found.dir,
      owner: found.owner,
      inPrompt,
      ...(wf.kind !== "sequence" && { kind: wf.kind }),
    });
  }
  const block = workflowBlock(workflows);
  return { workflows, ...(block && { workflowContext: block }) };
}
