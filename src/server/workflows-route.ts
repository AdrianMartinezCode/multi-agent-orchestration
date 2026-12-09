import type { Hono } from "hono";
import {
  listWorkflows,
  type WorkflowEntry,
  type WorkflowListing,
} from "../workflow-list.ts";
import { loadWorkflow } from "../workflow-load.ts";
import { byOrder } from "../workflow-router.ts";

/** A workflow as the page lists it: counts, who attaches it, its own errors (ADR 0108). */
export type WorkflowRowView = {
  name: string;
  owner: "shared" | "agent" | "team";
  ownerId?: string;
  description?: string;
  files: number;
  subWorkflows: number;
  attachedBy: string[];
  errors: string[];
};

/** One step of a workflow: a file at its root. */
export type WorkflowStepView = {
  id: string;
  order?: number;
  title: string;
  agent?: string;
  gate?: "human";
  next?: string[];
};

/** `GET /api/workflows`. */
export type WorkflowListingView = {
  workflows: WorkflowRowView[];
  errors: { file: string; message: string }[];
  unresolved: { by: string; name: string }[];
};

export type WorkflowDetailView = WorkflowRowView & {
  dir: string;
  /** `WORKFLOW.md` without its frontmatter; empty when the folder fails to load. */
  body: string;
  steps: WorkflowStepView[];
};

function rowOf(w: WorkflowEntry, listing: WorkflowListing): WorkflowRowView {
  return {
    name: w.name,
    owner: w.owner,
    ...(w.ownerId !== undefined && { ownerId: w.ownerId }),
    ...(w.description !== undefined && { description: w.description }),
    files: w.files ?? 0,
    subWorkflows: w.subWorkflows ?? 0,
    attachedBy: w.attachedBy,
    errors: listing.errors.filter((e) => e.dir === w.dir).map((e) => e.message),
  };
}

/**
 * `GET /api/workflows` and `GET /api/workflows/:name`, read on each call from
 * the same listing as `pnpm cli workflows` (ADR 0108). A name found under more
 * than one owner answers with the first in list order: shared, agents, teams.
 */
export function workflowsRoutes(app: Hono, deps: { agentsDir: string }): void {
  app.get("/api/workflows", (c) => {
    const listing = listWorkflows(deps.agentsDir);
    const view: WorkflowListingView = {
      workflows: listing.workflows.map((w) => rowOf(w, listing)),
      errors: listing.errors.map(({ file, message }) => ({ file, message })),
      unresolved: listing.unresolved,
    };
    return c.json(view);
  });

  app.get("/api/workflows/:name", (c) => {
    const name = c.req.param("name");
    const listing = listWorkflows(deps.agentsDir);
    const entry = listing.workflows.find((w) => w.name === name);
    if (!entry) return c.json({ error: `no workflow '${name}'` }, 404);
    const detail: WorkflowDetailView = {
      ...rowOf(entry, listing),
      dir: entry.dir,
      body: "",
      steps: [],
    };
    // A broken folder keeps its errors and has nothing else to show.
    if (detail.errors.length === 0) {
      const wf = loadWorkflow(entry.dir, 1, deps.agentsDir);
      detail.body = wf.body;
      detail.steps = wf.files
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
    return c.json(detail);
  });
}
