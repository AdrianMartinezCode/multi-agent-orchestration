// Workflow runs and their current step, derived from tasks when the page asks;
// nothing is stored (ADR 0115). A task is about a workflow when its input starts
// `Workflow: <name>`.
import { isFinal, type Task, type TaskStore } from "./store/tasks.ts";
import {
  listWorkflows,
  type WorkflowListing,
  type WorkflowStep,
  workflowSteps,
} from "./workflow-list.ts";

const HEAD = /^Workflow: (\S+)/;

/** The workflow a task's input names: `Workflow: dev-change, file: spec.md` gives `dev-change`. */
export function runWorkflowName(input: string): string | undefined {
  const name = HEAD.exec(input)?.[1]?.replace(/[,;:.]+$/, "");
  return name ? name : undefined;
}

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

/** What a run asked for: its input without the `Workflow:` line's header and `Workspace:` lines. */
function titleOf(input: string): string {
  const [head = "", ...rest] = input.split("\n");
  const first = head
    .replace(HEAD, "")
    .replace(/^[\s,;]*(file:\s*\S+)?[\s,;]*/, "");
  const line = [first, ...rest]
    .map((l) => l.trim())
    .find((l) => l !== "" && !l.startsWith("Workspace:"));
  return line ?? runWorkflowName(input) ?? "";
}

/**
 * Reads runs for one request. The workflow listing is read once, on the first
 * task that names a workflow, so a request with none costs nothing extra.
 */
export class RunReader {
  private listing: WorkflowListing | undefined;
  private readonly stepsByName = new Map<string, WorkflowStep[]>();

  constructor(
    private readonly store: { tasks: TaskStore },
    private readonly agentsDir: string,
    listing?: WorkflowListing,
  ) {
    this.listing = listing;
  }

  /** Root steps of the workflow `name`: the first in listing order; none if it is missing or broken. */
  stepsOf(name: string): WorkflowStep[] {
    const known = this.stepsByName.get(name);
    if (known) return known;
    this.listing ??= listWorkflows(this.agentsDir);
    const entry = this.listing.workflows.find((w) => w.name === name);
    let steps: WorkflowStep[] = [];
    if (entry) {
      try {
        steps = workflowSteps(entry.dir, this.agentsDir);
      } catch {
        // A broken folder has no steps; the page shows its errors.
      }
    }
    this.stepsByName.set(name, steps);
    return steps;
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
    const step = this.stepOf(task, this.stepsOf(workflow));
    return { ...task, workflow, ...(step && { step: step.id }) };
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
   * steps, not runs of their own.
   */
  runs(name: string): WorkflowRunView[] {
    const steps = this.stepsOf(name);
    return this.store.tasks
      .workflowTasks()
      .filter((t) => runWorkflowName(t.input) === name && !this.isStep(t))
      .map((t) => {
        const step = this.stepOf(t, steps);
        const index = step ? steps.indexOf(step) + 1 : 0;
        return {
          task: t.id,
          title: titleOf(t.input),
          state: t.state,
          costUsd: t.costUsd,
          ...(t.budgetUsd !== undefined && { budgetUsd: t.budgetUsd }),
          ...(step && { step: step.id, stepIndex: index }),
          steps: steps.length,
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
    for (const t of this.store.tasks.workflowTasks()) {
      const name = runWorkflowName(t.input);
      if (name === undefined || this.isStep(t)) continue;
      const c = out.get(name) ?? { runs: 0, running: 0 };
      c.runs += 1;
      if (!isFinal(t.state)) c.running += 1;
      out.set(name, c);
    }
    return out;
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
