// Every workflow folder (shared, agent, team) with its owner, counts and who
// attaches it, read fresh on each call (ADR 0108, 0110).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import {
  folderName,
  type PluginScope,
  qualify,
} from "../../core/domain/plugin-ids.ts";
import { corePluginRoot } from "../../core/domain/plugin-root.ts";
import { teamRoles } from "../../core/domain/team.ts";
import type {
  WorkflowEntry,
  WorkflowListing,
  WorkflowLoadError,
} from "../../core/domain/workflows/listing.ts";
import {
  type WorkflowOwner,
  workflowsDirOf,
} from "../../core/domain/workflows/resolve.ts";
import { loadAgents } from "./agents.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { loadTeams } from "./teams.ts";
import { loadWorkflow, resolveWorkflow } from "./workflows.ts";

function folders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (e) => e.isDirectory() && existsSync(join(dir, e.name, "WORKFLOW.md")),
    )
    .map((e) => e.name)
    .sort();
}

/** The `workflows:` names an agent's `agent.md` lists, read without loading the agent. */
function agentNames(agentsDir: string, id: string): string[] {
  const file = join(agentsDir, id, "agent.md");
  try {
    const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
    const names = (data as { workflows?: unknown } | null)?.workflows;
    return Array.isArray(names) ? names.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Lists every workflow folder below the project that owns `agentsDir`. In a
 * plugin (`scope`) the names and owner ids are `<plugin>.<folder>`.
 */
export function listWorkflows(
  agentsDir: string,
  scope?: PluginScope,
): WorkflowListing {
  const root = corePluginRoot(agentsDir).definitionsDir;
  // A plugin's `agents/` is optional; core's is not.
  const agentFolders = (existsSync(agentsDir) ? loadAgents(agentsDir) : []).map(
    (a) => a.id,
  );
  const teams = loadTeams(agentsDir, undefined, scope).teams;
  const rows = new Map<string, WorkflowEntry>();
  const errors: WorkflowLoadError[] = [];
  const unresolved: { by: string; name: string }[] = [];
  const full = (id: string) => qualify(scope?.id, id);

  const add = (
    owner: WorkflowOwner | undefined,
    base: string,
    name: string,
  ): void => {
    const dir = join(base, name);
    const row: WorkflowEntry = {
      name: full(name),
      owner: owner ? owner.kind : "shared",
      ...(owner && { ownerId: full(owner.id) }),
      attachedBy: [],
      dir,
    };
    try {
      const wf = loadWorkflow(dir, 1, agentsDir, scope);
      row.description = wf.description;
      row.kind = wf.kind;
      row.files = wf.files.length;
      row.subWorkflows = wf.subs.length;
    } catch (err) {
      const e = err as AgentConfigError;
      errors.push({
        file: e.file ?? join(dir, "WORKFLOW.md"),
        message: e.message,
        dir,
      });
    }
    rows.set(dir, row);
  };
  for (const name of folders(workflowsDirOf(root))) {
    add(undefined, workflowsDirOf(root), name);
  }
  const owners: WorkflowOwner[] = [
    ...agentFolders.map((id) => ({ kind: "agent", id }) as const),
    ...teams.map(
      (t) => ({ kind: "team", id: folderName(scope?.id, t.id) }) as const,
    ),
  ];
  for (const o of owners) {
    for (const name of folders(workflowsDirOf(root, o))) {
      add(o, workflowsDirOf(root, o), name);
    }
  }

  // An agent's names look in its folder, then its team's (ADR 0110).
  const attach = (
    by: string,
    owners: WorkflowOwner[],
    names: string[],
  ): void => {
    for (const name of names) {
      const short = folderName(scope?.id, name);
      try {
        const found = resolveWorkflow(root, owners, short);
        rows.get(found.dir)?.attachedBy.push(by);
      } catch {
        // A short name falls back to core's shared workflow (ADR 0154).
        const inCore =
          scope !== undefined &&
          !short.includes(".") &&
          existsSync(
            join(
              workflowsDirOf(
                corePluginRoot(scope.coreAgentsDir).definitionsDir,
              ),
              short,
              "WORKFLOW.md",
            ),
          );
        if (!inCore) unresolved.push({ by, name });
      }
    }
  };
  const teamOf = teamRoles(teams);
  for (const folder of agentFolders) {
    const id = full(folder);
    const team = teamOf.get(id)?.team;
    attach(
      `agent:${id}`,
      [
        { kind: "agent", id: folder },
        ...(team
          ? [{ kind: "team", id: folderName(scope?.id, team) } as const]
          : []),
      ],
      agentNames(agentsDir, folder),
    );
  }
  for (const t of teams) {
    attach(
      `team:${t.id}`,
      [{ kind: "team", id: folderName(scope?.id, t.id) }],
      t.workflowNames,
    );
  }
  return { workflows: [...rows.values()], errors, unresolved };
}
