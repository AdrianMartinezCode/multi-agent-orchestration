// Workflow runs and their current step, derived from tasks when the page asks;
// nothing is stored (ADR 0115). A task is about a workflow when its input starts
// `Workflow: <name>`.

import type { Definitions } from "../../../ports/definitions.ts";
import type { Task, TaskStore } from "../../../ports/store/task.ts";
import { isFinal } from "../../domain/task.ts";
import type {
  WorkflowListing,
  WorkflowStep,
} from "../../domain/workflows/listing.ts";
import {
  runWorkflowName,
  workflowRequest,
} from "../../domain/workflows/title.ts";
import type { Workflow } from "../../domain/workflows/workflow.ts";
import {
  type KindRunStep,
  type KindStore,
  kindRuntime,
} from "../workflows/kind-runtime.ts";

export { runWorkflowName };

/** One run in `GET /api/workflows/:name`. */
export type WorkflowRunView = {
  task: string;
  title: string;
  state: Task["state"];
  costUsd: number;
  budgetUsd?: number;
  /** The id of the step the run is at. */
  step?: string;
  /** Its place in the workflow, from 1. */
  stepIndex?: number;
  /** How many steps the workflow has. */
  steps: number;
  thread: string;
  createdAt: string;
};

/**
 * Reads runs for one request. The workflow listing is read once, on the first
 * task that names a workflow, so a request with none costs nothing extra.
 */
export class RunReader {
  private listing: WorkflowListing | undefined;
  private readonly stepsByName = new Map<string, WorkflowStep[]>();
  private readonly wfByName = new Map<string, Workflow | null>();

  constructor(
    private readonly store: KindStore & { tasks: TaskStore },
    private readonly defs: Definitions,
    listing?: WorkflowListing,
  ) {
    this.listing = listing;
  }

  /** Root steps of the workflow `name`: the first in listing order; none if it is missing or broken. */
  stepsOf(name: string): WorkflowStep[] {
    const known = this.stepsByName.get(name);
    if (known) return known;
    this.listing ??= this.defs.workflows();
    const entry = this.listing.workflows.find((w) => w.name === name);
    let steps: WorkflowStep[] = [];
    if (entry) {
      try {
        steps = this.defs.workflowSteps(entry.dir);
      } catch {
        // A broken folder has no steps; the page shows its errors.
      }
    }
    this.stepsByName.set(name, steps);
    return steps;
  }

  /** The loaded workflow `name` (first in listing order); null if missing or broken. */
  private workflowOf(name: string): Workflow | null {
    if (this.wfByName.has(name)) return this.wfByName.get(name) ?? null;
    this.listing ??= this.defs.workflows();
    const entry = this.listing.workflows.find((w) => w.name === name);
    let wf: Workflow | null = null;
    if (entry) {
      try {
        wf = this.defs.workflow(entry.dir);
      } catch {
        // A broken folder has no steps.
      }
    }
    this.wfByName.set(name, wf);
    return wf;
  }

  /**
   * Where an open run of `name` is: its kind's own rule when it has one
   * (ADR 0123), else the root-file rule of `stepOf`.
   */
  private runStepOf(name: string, task: Task): KindRunStep | undefined {
    if (isFinal(task.state)) return undefined;
    const wf = this.workflowOf(name);
    const own = wf ? kindRuntime(wf.kind)?.runStep : undefined;
    if (wf && own) return own(wf, task, this.store);
    const steps = this.stepsOf(name);
    const step = this.stepOf(task, steps);
    return step
      ? {
          step: step.id,
          stepIndex: steps.indexOf(step) + 1,
          steps: steps.length,
        }
      : undefined;
  }

  /**
   * The step an open task is at: the step whose agent is the agent of its
   * newest open subtask, or of the task itself when none is open. None when the
   * task is over, when no step names that agent, or when two do (`build` and
   * `fix` can share an agent, and the task cannot say which).
   */
  stepOf(task: Task, steps: WorkflowStep[]): WorkflowStep | undefined {
    if (isFinal(task.state)) return undefined;
    const open = this.store.tasks
      .children(task.id)
      .filter((c) => !isFinal(c.state));
    const agent = (open[open.length - 1] ?? task).agent;
    const named = steps.filter((s) => s.agent === agent);
    return named.length === 1 ? named[0] : undefined;
  }

  /** The task with `workflow` and `step` filled in, or as it is when it names no workflow. */
  annotate(task: Task): Task {
    const workflow = runWorkflowName(task.input);
    if (workflow === undefined) return task;
    const at = this.runStepOf(workflow, task);
    return { ...task, workflow, ...(at && { step: at.step }) };
  }

  /** `workflow` and `step` of each thread's newest workflow task. */
  threadFields(
    threads: readonly string[],
  ): Map<string, { workflow: string; step?: string }> {
    const out = new Map<string, { workflow: string; step?: string }>();
    for (const task of this.store.tasks.workflowTasks()) {
      if (out.has(task.thread) || !threads.includes(task.thread)) continue;
      const { workflow, step } = this.annotate(task);
      if (workflow !== undefined) {
        out.set(task.thread, { workflow, ...(step && { step }) });
      }
    }
    return out;
  }

  /**
   * The runs of `name`, newest first. A run is the first task of its workflow:
   * the subtasks a lead hands out with the same `Workflow:` header are its
   * steps, not runs of their own. When the lead's own task names no workflow
   * (a request written as prose, with the workflow in its body), that task is
   * the run of the steps below it.
   */
  runs(name: string): WorkflowRunView[] {
    const steps = this.stepsOf(name);
    return this.runTasks()
      .filter((r) => r.name === name)
      .map(({ task: t }) => {
        const at = this.runStepOf(name, t);
        return {
          task: t.id,
          title: workflowRequest(t.input),
          state: t.state,
          costUsd: t.costUsd,
          ...(t.budgetUsd !== undefined && { budgetUsd: t.budgetUsd }),
          ...(at && { step: at.step, stepIndex: at.stepIndex }),
          steps: at?.steps ?? steps.length,
          thread: t.thread,
          createdAt: t.createdAt,
        };
      });
  }

  /**
   * Run counts of every workflow that has one, for the list: the same runs as
   * `runs(name)` without the step of each, so the list needs no detail.
   */
  counts(): Map<string, { runs: number; running: number }> {
    const out = new Map<string, { runs: number; running: number }>();
    for (const { name, task } of this.runTasks()) {
      const c = out.get(name) ?? { runs: 0, running: 0 };
      c.runs += 1;
      if (!isFinal(task.state)) c.running += 1;
      out.set(name, c);
    }
    return out;
  }

  /** Every run of every workflow, each once, newest first. */
  private runTasks(): { name: string; task: Task }[] {
    const seen = new Set<string>();
    const out: { name: string; task: Task }[] = [];
    for (const t of this.store.tasks.workflowTasks()) {
      const name = runWorkflowName(t.input);
      if (name === undefined || this.isStep(t)) continue;
      const task = this.runOf(t);
      const key = `${name}\0${task.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, task });
    }
    return out.sort((a, b) =>
      a.task.createdAt < b.task.createdAt
        ? 1
        : a.task.createdAt > b.task.createdAt
          ? -1
          : 0,
    );
  }

  /** The run a workflow task belongs to: its parent when that names no workflow, else itself. */
  private runOf(task: Task): Task {
    if (task.parentTaskId === undefined) return task;
    const parent = this.store.tasks.get(task.parentTaskId);
    return parent && runWorkflowName(parent.input) === undefined
      ? parent
      : task;
  }

  /** A subtask whose parent names the same workflow. */
  private isStep(task: Task): boolean {
    if (task.parentTaskId === undefined) return false;
    const parent = this.store.tasks.get(task.parentTaskId);
    return (
      parent !== null &&
      runWorkflowName(parent.input) === runWorkflowName(task.input)
    );
  }
}
