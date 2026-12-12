// Every workflow folder (shared, agent, team) with its owner, counts and who
// attaches it, read fresh on each call (ADR 0108, 0110). Shared by `cli
// workflows` and `GET /api/workflows`; it only reports.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadAgents } from "./agent.ts";
import { type AgentConfigError, splitFrontmatter } from "./frontmatter.ts";
import { loadTeams, teamRoles } from "./teams.ts";
import type { WorkflowKind } from "./core/domain/workflows/kinds/index.ts";
import { loadWorkflow } from "./workflow-load.ts";
import {
  resolveWorkflow,
  type WorkflowOwner,
  workflowsDirOf,
} from "./workflow-resolve.ts";
import { byOrder } from "./workflow-router.ts";

export type WorkflowEntry = {
  name: string;
  owner: "shared" | "agent" | "team";
  ownerId?: string;
  /** Absent when the folder fails to load. */
  description?: string;
  /** `kind:` of `WORKFLOW.md` (ADR 0122); absent when the folder fails to load. */
  kind?: WorkflowKind;
  files?: number;
  subWorkflows?: number;
  /** `agent:<id>` and `team:<id>` that name it. */
  attachedBy: string[];
  dir: string;
};

/** A folder that fails to load; `dir` says which entry it belongs to. */
export type WorkflowLoadError = { file: string; message: string; dir: string };

export type WorkflowListing = {
  workflows: WorkflowEntry[];
  errors: WorkflowLoadError[];
  /** Attached names that resolve nowhere. */
  unresolved: { by: string; name: string }[];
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

/** Lists every workflow folder below the project that owns `agentsDir`. */
export function listWorkflows(agentsDir: string): WorkflowListing {
  const root = dirname(resolve(agentsDir));
  const agentIds = loadAgents(agentsDir).map((a) => a.id);
  const teams = loadTeams(agentsDir).teams;
  const rows = new Map<string, WorkflowEntry>();
  const errors: WorkflowLoadError[] = [];
  const unresolved: { by: string; name: string }[] = [];

  const add = (
    owner: WorkflowOwner | undefined,
    base: string,
    name: string,
  ): void => {
    const dir = join(base, name);
    const row: WorkflowEntry = {
      name,
      owner: owner ? owner.kind : "shared",
      ...(owner && { ownerId: owner.id }),
      attachedBy: [],
      dir,
    };
    try {
      const wf = loadWorkflow(dir, 1, agentsDir);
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
      agentNames(agentsDir, id),
    );
  }
  for (const t of teams) {
    attach(`team:${t.id}`, [{ kind: "team", id: t.id }], t.workflowNames);
  }
  return { workflows: [...rows.values()], errors, unresolved };
}

/** One step of a workflow: a file at its root, in router order. */
export type WorkflowStep = {
  id: string;
  order?: number;
  title: string;
  agent?: string;
  gate?: "human";
  next?: string[];
};

/** The root files of the workflow in `dir` as steps; throws when it fails to load. */
export function workflowSteps(dir: string, agentsDir: string): WorkflowStep[] {
  return loadWorkflow(dir, 1, agentsDir)
    .files.filter((f) => f.group === "")
    .sort(byOrder)
    .map((f) => ({
      id: f.name,
      ...(f.order !== undefined && { order: f.order }),
      title: f.description,
      ...(f.agent !== undefined && { agent: f.agent }),
      ...(f.gate !== undefined && { gate: f.gate }),
      ...(f.next !== undefined && { next: f.next }),
    }));
}

/**
 * Names of the workflows that resolve and are attached by any of `by`
 * (`agent:<id>`, `team:<id>`), once each, in listing order.
 */
export function attachedNames(
  listing: WorkflowListing,
  by: string[],
): string[] {
  const names: string[] = [];
  for (const w of listing.workflows) {
    if (w.attachedBy.some((b) => by.includes(b)) && !names.includes(w.name)) {
      names.push(w.name);
    }
  }
  return names;
}

/**
 * The workflows an agent reads (its own and its team's) in which a step names
 * it, with those steps' ids. A workflow that fails to load is left out.
 */
export function agentSteps(
  listing: WorkflowListing,
  agentsDir: string,
  agent: string,
  team?: string,
): { name: string; steps: string[] }[] {
  const by = [`agent:${agent}`, ...(team ? [`team:${team}`] : [])];
  const out: { name: string; steps: string[] }[] = [];
  for (const w of listing.workflows) {
    if (!w.attachedBy.some((b) => by.includes(b))) continue;
    if (out.some((o) => o.name === w.name)) continue;
    try {
      const steps = workflowSteps(w.dir, agentsDir)
        .filter((s) => s.agent === agent)
        .map((s) => s.id);
      if (steps.length > 0) out.push({ name: w.name, steps });
    } catch {
      // A broken folder has no steps to show.
    }
  }
  return out;
}
