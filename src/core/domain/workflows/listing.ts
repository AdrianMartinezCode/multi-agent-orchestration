// What a listing of workflow folders (shared, agent, team) holds and what is
// asked of it (ADR 0108, 0110). The listing is read by the definitions port
// (adapters/definitions/workflow-listing.ts); shared by `cli workflows` and
// `GET /api/workflows`. It only reports.
import type { WorkflowKind } from "./kinds/index.ts";
import { byOrder } from "./router.ts";
import type { Workflow } from "./workflow.ts";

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

/** One step of a workflow: a file at its root, in router order. */
export type WorkflowStep = {
  id: string;
  order?: number;
  title: string;
  agent?: string;
  gate?: "human";
  next?: string[];
};

/** The root files of a loaded workflow as steps. */
export function stepsOf(wf: Workflow): WorkflowStep[] {
  return wf.files
    .filter((f) => f.group === "")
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
 * `load` reads the workflow in a folder.
 */
export function agentSteps(
  listing: WorkflowListing,
  load: (dir: string) => Workflow,
  agent: string,
  team?: string,
): { name: string; steps: string[] }[] {
  const by = [`agent:${agent}`, ...(team ? [`team:${team}`] : [])];
  const out: { name: string; steps: string[] }[] = [];
  for (const w of listing.workflows) {
    if (!w.attachedBy.some((b) => by.includes(b))) continue;
    if (out.some((o) => o.name === w.name)) continue;
    try {
      const steps = stepsOf(load(w.dir))
        .filter((s) => s.agent === agent)
        .map((s) => s.id);
      if (steps.length > 0) out.push({ name: w.name, steps });
    } catch {
      // A broken folder has no steps to show.
    }
  }
  return out;
}
