import type { Hono } from "hono";
import { listWorkflows } from "../../adapters/definitions/workflow-listing.ts";
import {
  loadWorkflow,
  workflowSteps,
} from "../../adapters/definitions/workflows.ts";
import {
  RunReader,
  type WorkflowRunView,
} from "../../core/app/queries/workflow-runs.ts";
import type { TaskServiceDeps } from "../../core/app/task-service.ts";
import {
  kindDef,
  type WorkflowKind,
} from "../../core/domain/workflows/kinds/index.ts";
import type {
  WorkflowEntry,
  WorkflowListing,
  WorkflowStep,
} from "../../core/domain/workflows/listing.ts";

/** A workflow as the page lists it: counts, who attaches it, its own errors (ADR 0108). */
export type WorkflowRowView = {
  name: string;
  owner: "shared" | "agent" | "team";
  ownerId?: string;
  description?: string;
  /** `kind:` of `WORKFLOW.md` (ADR 0122); absent when the folder fails to load. */
  kind?: WorkflowKind;
  files: number;
  subWorkflows: number;
  attachedBy: string[];
  errors: string[];
  /** Runs of the workflow, and how many are not over (ADR 0115). */
  runs: number;
  running: number;
};

/** One step of a workflow: a file at its root. */
export type WorkflowStepView = WorkflowStep;

export type { WorkflowRunView };

/** `GET /api/workflows`. */
export type WorkflowListingView = {
  workflows: WorkflowRowView[];
  errors: { file: string; message: string }[];
  unresolved: { by: string; name: string }[];
};

export type WorkflowDetailView = RowFields & {
  dir: string;
  /** `WORKFLOW.md` without its frontmatter; empty when the folder fails to load. */
  body: string;
  steps: WorkflowStepView[];
  /** Tasks whose input starts `Workflow: <name>`, newest first (ADR 0115). */
  runs: WorkflowRunView[];
  /** What the workflow's kind adds for the page (ADR 0122); absent when nothing. */
  kindView?: unknown;
};

/** The detail's `runs` is the list itself; the row's `runs` is its count. */
type RowFields = Omit<WorkflowRowView, "runs" | "running">;

function rowOf(w: WorkflowEntry, listing: WorkflowListing): RowFields {
  return {
    name: w.name,
    owner: w.owner,
    ...(w.ownerId !== undefined && { ownerId: w.ownerId }),
    ...(w.description !== undefined && { description: w.description }),
    ...(w.kind !== undefined && { kind: w.kind }),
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
export function workflowsRoutes(
  app: Hono,
  deps: Pick<TaskServiceDeps, "agentsDir" | "store">,
): void {
  app.get("/api/workflows", (c) => {
    const listing = listWorkflows(deps.agentsDir);
    const counts = new RunReader(deps.store, deps.agentsDir, listing).counts();
    const view: WorkflowListingView = {
      workflows: listing.workflows.map((w) => ({
        ...rowOf(w, listing),
        ...(counts.get(w.name) ?? { runs: 0, running: 0 }),
      })),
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
      runs: [],
    };
    detail.runs = new RunReader(deps.store, deps.agentsDir, listing).runs(name);
    // A broken folder keeps its errors and has no body or steps to show.
    if (detail.errors.length === 0) {
      const wf = loadWorkflow(entry.dir, 1, deps.agentsDir);
      detail.body = wf.body;
      detail.steps = workflowSteps(entry.dir, deps.agentsDir);
      const extra = kindDef(wf.kind).view?.(wf, {
        agentsDir: deps.agentsDir,
        store: deps.store,
        runs: detail.runs,
      });
      if (extra !== undefined) detail.kindView = extra;
    }
    return c.json(detail);
  });
}
