import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadAgents } from "../agent.ts";
import { type AgentConfigError, splitFrontmatter } from "../frontmatter.ts";
import { loadTeams, teamRoles } from "../teams.ts";
import { loadWorkflow } from "../workflow-load.ts";
import {
  resolveWorkflow,
  type WorkflowOwner,
  workflowsDirOf,
} from "../workflow-resolve.ts";
import type { CommandContext } from "./commands.ts";

type Row = {
  name: string;
  owner: "shared" | "agent" | "team";
  ownerId?: string;
  description?: string;
  files?: number;
  subWorkflows?: number;
  attachedBy: string[];
  dir: string;
};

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
 * Prints every workflow folder (shared, agent, team) with its owner, files,
 * sub-workflows and who attaches it, folders that fail to load, and attached
 * names that resolve nowhere (ADR 0108). It only reports.
 */
export function workflows(ctx: CommandContext, json: boolean): void {
  const root = dirname(resolve(ctx.agentsDir));
  const agentIds = loadAgents(ctx.agentsDir).map((a) => a.id);
  const teams = loadTeams(ctx.agentsDir).teams;
  const rows = new Map<string, Row>();
  const errors: { file: string; message: string }[] = [];
  const unresolved: { by: string; name: string }[] = [];

  const add = (
    owner: WorkflowOwner | undefined,
    base: string,
    name: string,
  ): void => {
    const dir = join(base, name);
    const row: Row = {
      name,
      owner: owner ? owner.kind : "shared",
      ...(owner && { ownerId: owner.id }),
      attachedBy: [],
      dir,
    };
    try {
      const wf = loadWorkflow(dir, 1, ctx.agentsDir);
      row.description = wf.description;
      row.files = wf.files.length;
      row.subWorkflows = wf.subs.length;
    } catch (err) {
      const e = err as AgentConfigError;
      errors.push({
        file: e.file ?? join(dir, "WORKFLOW.md"),
        message: e.message,
      });
    }
    rows.set(dir, row);
  };
  for (const name of folders(workflowsDirOf(root))) {
    add(undefined, workflowsDirOf(root), name);
  }
  const owners: WorkflowOwner[] = [
    ...agentIds.map((id) => ({ kind: "agent", id }) as const),
    ...teams.map((t) => ({ kind: "team", id: t.id }) as const),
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
      try {
        const found = resolveWorkflow(root, owners, name);
        rows.get(found.dir)?.attachedBy.push(by);
      } catch {
        unresolved.push({ by, name });
      }
    }
  };
  const teamOf = teamRoles(teams);
  for (const id of agentIds) {
    const team = teamOf.get(id)?.team;
    attach(
      `agent:${id}`,
      [
        { kind: "agent", id },
        ...(team ? [{ kind: "team", id: team } as const] : []),
      ],
      agentNames(ctx.agentsDir, id),
    );
  }
  for (const t of teams) {
    attach(`team:${t.id}`, [{ kind: "team", id: t.id }], t.workflowNames);
  }

  const list = [...rows.values()];
  if (json) {
    ctx.out(JSON.stringify({ workflows: list, errors, unresolved }, null, 2));
    return;
  }
  if (list.length === 0) ctx.out("workflows: none");
  for (const w of list) {
    const owner = w.ownerId ? `${w.owner} ${w.ownerId}` : w.owner;
    ctx.out(`${w.name}  (${owner})`);
    if (w.description !== undefined) {
      ctx.out(`  ${w.description}`);
      ctx.out(`  ${w.files} files, ${w.subWorkflows} sub-workflows`);
    }
    ctx.out(
      `  attached by: ${w.attachedBy.length > 0 ? w.attachedBy.join(", ") : "none"}`,
    );
  }
  if (errors.length > 0) {
    ctx.out("broken:");
    for (const e of errors) ctx.out(`  ${e.message}`);
  }
  if (unresolved.length > 0) {
    ctx.out("not found:");
    for (const u of unresolved) ctx.out(`  ${u.by} names "${u.name}"`);
  }
}
