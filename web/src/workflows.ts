// The words and small rules of the Workflows view (redesign step 9); the
// server decides what a step and a run are (ADR 0115), this only says them.
import type { WorkflowRow, WorkflowRun, WorkflowStep } from "./wire.ts";

const FINAL = new Set(["completed", "failed", "canceled"]);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2 running · 7 runs", "7 runs", or "not attached · 0 runs". */
export function runsLine(
  w: Pick<WorkflowRow, "runs" | "running" | "attachedBy">,
): string {
  const runs = plural(w.runs, "run");
  if (w.attachedBy.length === 0) return `not attached · ${runs}`;
  return w.running > 0 ? `${w.running} running · ${runs}` : runs;
}

/** Who owns the folder: "shared", "team dev", "agent builder". */
export function ownerLabel(w: Pick<WorkflowRow, "owner" | "ownerId">): string {
  return w.owner === "shared" || !w.ownerId
    ? w.owner
    : `${w.owner} ${w.ownerId}`;
}

/** The rows whose name, description, owner or attaching team or agent holds the query. */
export function searchWorkflows(
  rows: WorkflowRow[],
  query: string,
): WorkflowRow[] {
  const q = query.trim().toLowerCase();
  if (q === "") return rows;
  return rows.filter((w) =>
    [w.name, w.description ?? "", ownerLabel(w), ...w.attachedBy].some((s) =>
      s.toLowerCase().includes(q),
    ),
  );
}

/** "review 3/5": the step a run is at and its place; null when it has no step. */
export function stepChip(
  run: Pick<WorkflowRun, "step" | "stepIndex" | "steps">,
): string | null {
  return run.step === undefined || run.stepIndex === undefined
    ? null
    : `${run.step} ${run.stepIndex}/${run.steps}`;
}

/**
 * The chip on thread, task and header rows: "dev-change · build 2/5". Tasks and
 * threads carry the step's id only, so the place comes from the workflow's step
 * ids when they are known; without them it is "dev-change · build", and with no
 * step just the workflow.
 */
export function workflowChipText(
  workflow: string,
  step: string | undefined,
  stepIds: readonly string[] | undefined,
): string {
  if (step === undefined) return workflow;
  const at = stepIds?.indexOf(step) ?? -1;
  const place =
    stepIds && at >= 0
      ? stepChip({ step, stepIndex: at + 1, steps: stepIds.length })
      : null;
  return `${workflow} · ${place ?? step}`;
}

/** What an agent card says of a workflow: "dev-change: build, fix". */
export function workflowStepsLine(w: {
  name: string;
  steps: string[];
}): string {
  return w.steps.length === 0 ? w.name : `${w.name}: ${w.steps.join(", ")}`;
}

export type Loop = { from: string; to: string; text: string };

/** The steps whose `next` goes back to the same step or an earlier one. */
export function loopsOf(steps: WorkflowStep[]): Loop[] {
  const at = new Map(steps.map((s, i) => [s.id, i]));
  return steps.flatMap((s, i) =>
    (s.next ?? [])
      .filter((to) => (at.get(to) ?? Number.POSITIVE_INFINITY) <= i)
      .map((to) => ({
        from: s.id,
        to,
        text: `${s.id} goes back to ${to} (next: ${to})`,
      })),
  );
}

/** How many runs that are not over are at each step, by step id. */
export function runsAtSteps(runs: WorkflowRun[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of runs) {
    if (r.step === undefined || FINAL.has(r.state)) continue;
    out[r.step] = (out[r.step] ?? 0) + 1;
  }
  return out;
}
