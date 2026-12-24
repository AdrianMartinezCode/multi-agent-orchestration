// The labelling dispatcher (L2): every 5 minutes it retries the labelling tasks
// that ended without an answer and, while the switch is on, makes a labeller
// task and its job for the oldest queued items, within `maxRunning` and
// `dailyUsd`. A job is inserted in the transaction of its task, so a restart
// neither loses an item nor makes a second task.
import { projectPath } from "../../../adapters/git/workspace.ts";
import { emitCancelled } from "../../../core/app/dismiss.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { applyTaskOps } from "../../../core/app/tasks.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import {
  buildItem,
  isLabeller,
  LABELLER_AGENT,
  parseItemRef,
} from "../app/item.ts";
import {
  allLabellingItems,
  dispatchable,
  type LabellingDeps,
} from "../app/labelling.ts";
import { heldOut } from "../app/trace.ts";
import type { LabelJob } from "../ports/store.ts";
import { itemSource, traceSourceOf } from "./item-tool.ts";
import { loadRubrics } from "./rubrics.ts";

export const LABEL_EVERY_MS = 5 * 60_000;
/** Who requests the labelling tasks; a trial's are not part of the daily cap. */
export const LABEL_CALLER = "evals:label";
export const LABEL_TRIAL_CALLER = "evals:label-trial";
/**
 * The workspace of an item whose task had no repo. No folder can exist there, so
 * the runner gives the labeller an empty repo. With none named, the labeller
 * would run in its own default, the server's repo.
 */
const NO_WORKSPACE = "/dev/null/no-repo";

export type LabellingHubDeps = Pick<
  TaskServiceDeps,
  "store" | "definitions" | "ids" | "events" | "clock" | "workspace" | "cancels"
>;

/** What the view and the dispatcher read, from a server's task service. */
export function labellingDepsFor(deps: LabellingHubDeps): LabellingDeps {
  const { store, definitions } = deps;
  const { rubrics } = loadRubrics(definitions.root.definitionsDir);
  return {
    store: store.evals,
    clock: deps.clock,
    rubricSha: (name) => rubrics.get(name)?.sha ?? null,
    heldOut: (id) => heldOut(traceSourceOf(store), id),
    taskCost: (id) => store.tasks.get(id)?.costUsd ?? null,
    labeller: (agent) => isLabeller(agent, definitions.spec(agent)),
  };
}

type Start = {
  taskId: string;
  rubric: string;
  /** The labeller. */
  agent: string;
  caller: typeof LABEL_CALLER | typeof LABEL_TRIAL_CALLER;
  taskUsd: number;
  /** The job made with the task; none for a trial. */
  job?: { rubricSha: string; attempt: number; retries?: string };
};

const budgetOf = (spec: AgentSpec | null, taskUsd: number): number =>
  Math.min(taskUsd, spec?.maxBudgetUsd ?? taskUsd);

/** The judged task's repo, else its agent's default, as the labeller's workspace. */
function workspaceFor(
  deps: LabellingHubDeps,
  labeller: AgentSpec,
  taskId: string,
): string {
  const judged = deps.store.tasks.get(taskId);
  const path =
    judged?.workspace ??
    (judged ? deps.definitions.spec(judged.agent)?.workspace : undefined);
  if (!path) return NO_WORKSPACE;
  const root = deps.definitions.root.repoDir;
  const made = deps.workspace.taskWorkspace(root, labeller, path);
  // A repo that is gone is kept as named: it must not fail the labelling.
  return ("workspace" in made && made.workspace) || projectPath(root, path);
}

/**
 * Makes labelling tasks on a server's task service. Like a report's
 * investigation, the task is an op applied here: only the server makes it, and
 * the labeller accepts no caller's `create_task`.
 */
export function labellingHubFor(deps: LabellingHubDeps) {
  const { store } = deps;
  return {
    start(start: Start): { taskId: string } | { error: string } {
      const spec = deps.definitions.spec(start.agent);
      if (!spec) return { error: `no agent ${start.agent} to label` };
      const id = deps.ids.taskId();
      const workspace = workspaceFor(deps, spec, start.taskId);
      const { queued } = store.transaction(() => {
        const { job } = start;
        if (job) {
          const at = new Date(deps.clock.now()).toISOString();
          if (job.retries !== undefined) {
            store.evals.updateLabelJob(job.retries, {
              state: "retried",
              endedAt: at,
            });
          }
          store.evals.insertLabelJob({
            id: deps.ids.uuid(),
            taskId: start.taskId,
            rubric: start.rubric,
            rubricSha: job.rubricSha,
            attempt: job.attempt,
            labelTaskId: id,
            state: "working",
            verdict: null,
            rationale: null,
            evidence: [],
            error: null,
            model: null,
            createdAt: at,
            endedAt: null,
          });
        }
        return applyTaskOps(store, [
          {
            op: "create",
            id,
            agent: start.agent,
            input: `Label item ${start.taskId}:${start.rubric}.`,
            requestedBy: start.caller,
            budgetUsd: budgetOf(spec, start.taskUsd),
            workspace,
          },
        ]);
      });
      for (const message of queued) {
        deps.events?.emit({ type: "message_queued", message });
      }
      return { taskId: id };
    },
  };
}

/**
 * What today's labelling may still come to: what the tasks that ended cost, and
 * the whole budget of each one still running (never its cost as well).
 */
function committedUsd(
  deps: LabellingHubDeps,
  now: number,
  taskUsd: number,
): number {
  const midnight = `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`;
  let usd = deps.store.evals.labellingSpend(midnight);
  for (const job of deps.store.evals.labelJobs()) {
    const task = deps.store.tasks.get(job.labelTaskId);
    if (!task || isFinal(task.state)) continue;
    if (task.createdAt >= midnight) usd -= task.costUsd;
    usd += Math.max(task.budgetUsd ?? taskUsd, task.costUsd);
  }
  return usd;
}

const working = (jobs: LabelJob[]): LabelJob[] =>
  jobs.filter((j) => j.state === "working");

/** The attempts at one item, at every rubric version. */
const jobsOf = (
  jobs: LabelJob[],
  item: Pick<LabelJob, "taskId" | "rubric">,
): LabelJob[] =>
  jobs.filter((j) => j.taskId === item.taskId && j.rubric === item.rubric);

/** The number after the last attempt at this version. */
const nextAttempt = (jobs: LabelJob[], rubricSha: string): number =>
  Math.max(
    0,
    ...jobs.filter((j) => j.rubricSha === rubricSha).map((j) => j.attempt),
  ) + 1;

/** One retry only: whether `job` is it, as the attempt before it was retried. */
const isRetry = (jobs: LabelJob[], job: LabelJob): boolean =>
  jobsOf(jobs, job).some(
    (j) =>
      j.state === "retried" &&
      j.rubricSha === job.rubricSha &&
      j.attempt === job.attempt - 1,
  );

/**
 * Ends a labelling task that asked a question: nobody can answer it, and while
 * it waits it holds a place under `maxRunning` and its budget.
 */
function cancelAsking(deps: LabellingHubDeps, taskId: string): void {
  const { cancelled } = deps.store.transaction(() =>
    applyTaskOps(deps.store, [
      {
        op: "cancel",
        taskId,
        by: LABEL_CALLER,
        reason: "the labelling task asked a question",
      },
    ]),
  );
  emitCancelled(deps, cancelled);
}

/** One round of the dispatcher at `now`. */
export function labellingTick(deps: LabellingHubDeps, now: number): void {
  const store = deps.store.evals;
  const { enabled, maxRunning, dailyUsd, taskUsd } = store.labellingSettings();
  const hub = labellingHubFor(deps);
  const view = labellingDepsFor(deps);
  const affordable = (agent: string): boolean =>
    committedUsd(deps, now, taskUsd) +
      budgetOf(deps.definitions.spec(agent), taskUsd) <=
    // Sums of cents are not exact.
    dailyUsd + 1e-9;

  // Retries go on with the switch off: they finish what was started.
  for (const job of working(store.labelJobs())) {
    if (deps.store.tasks.get(job.labelTaskId)?.state === "input-required") {
      cancelAsking(deps, job.labelTaskId);
    }
    const task = deps.store.tasks.get(job.labelTaskId);
    if (task && !isFinal(task.state)) continue;
    const fail = (error: string): void => {
      store.updateLabelJob(job.id, {
        state: "failed",
        error,
        endedAt: new Date(now).toISOString(),
      });
    };
    // A retry costs money, and a human's label wins whatever it would say.
    const label = store.labels(job.rubric).find((l) => l.taskId === job.taskId);
    if (label?.by === "human") {
      fail("a human labelled the item meanwhile");
      continue;
    }
    // A new version of the rubric is a new item's worth of work, not a retry.
    if (
      isRetry(store.labelJobs(), job) ||
      view.rubricSha(job.rubric) !== job.rubricSha
    ) {
      fail(task?.error ?? "the labelling task ended without a label");
      continue;
    }
    const agent = task?.agent ?? LABELLER_AGENT;
    // Over the cap, the job stays as it is and a later tick retries it.
    if (!affordable(agent)) continue;
    hub.start({
      taskId: job.taskId,
      rubric: job.rubric,
      agent,
      caller: LABEL_CALLER,
      taskUsd,
      job: {
        rubricSha: job.rubricSha,
        attempt: job.attempt + 1,
        retries: job.id,
      },
    });
  }
  if (!enabled) return;

  let running = working(store.labelJobs()).length;
  for (const item of dispatchable(allLabellingItems(view))) {
    if (running >= maxRunning || !affordable(LABELLER_AGENT)) return;
    const jobs = jobsOf(store.labelJobs(), item);
    // A job at an older version may still run: one task per item at a time.
    if (working(jobs).length > 0) continue;
    const made = hub.start({
      taskId: item.taskId,
      rubric: item.rubric,
      agent: LABELLER_AGENT,
      caller: LABEL_CALLER,
      taskUsd,
      job: {
        rubricSha: item.rubricSha,
        attempt: nextAttempt(jobs, item.rubricSha),
      },
    });
    if ("error" in made) throw new Error(made.error);
    running++;
  }
}

/**
 * Labels one named item now, whatever the switch and the daily cap say. A trial
 * makes only the task, so its answer is recorded nowhere.
 */
export function labelItem(
  deps: LabellingHubDeps,
  ref: string,
  options: { trial?: boolean; agent?: string } = {},
): { taskId: string } | { error: string } {
  const agent = options.agent ?? LABELLER_AGENT;
  const view = labellingDepsFor(deps);
  if (!view.labeller(agent)) return { error: `agent ${agent} is no labeller` };
  const parsed = parseItemRef(ref);
  if ("error" in parsed) return parsed;
  // Refuses an unknown task or rubric, and the judge's and labellers' tasks.
  const built = buildItem(itemSource(deps.store, deps.definitions), ref);
  if ("error" in built) return built;
  const { taskId, rubric } = parsed;
  if (view.heldOut(taskId)) {
    return { error: `task ${taskId} belongs to a held-out run: not labelled` };
  }
  const { taskUsd } = deps.store.evals.labellingSettings();
  const start = { taskId, rubric, agent, taskUsd };
  const hub = labellingHubFor(deps);
  if (options.trial) {
    return hub.start({ ...start, caller: LABEL_TRIAL_CALLER });
  }

  const item = allLabellingItems(view, rubric).find((i) => i.taskId === taskId);
  if (!item) return { error: `${ref} is not a judged item` };
  if (item.label?.by === "human") {
    return { error: `${ref} has a human label` };
  }
  const jobs = jobsOf(deps.store.evals.labelJobs(), { taskId, rubric });
  // A current label keeps the item `labelled` during a relabel: ask the jobs.
  if (working(jobs).length > 0) {
    return { error: `${ref} is already being labelled` };
  }
  return hub.start({
    ...start,
    caller: LABEL_CALLER,
    job: {
      rubricSha: item.rubricSha,
      attempt: nextAttempt(jobs, item.rubricSha),
    },
  });
}

/**
 * Ticks now and every 5 minutes; a tick that fails is logged and the next one
 * runs. Returns the stop function.
 */
export function startLabelling(deps: LabellingHubDeps): () => void {
  const tick = () => {
    try {
      labellingTick(deps, deps.clock.now());
    } catch (err) {
      process.stderr.write(`labelling: ${String(err)}\n`);
    }
  };
  tick();
  return deps.clock.every(LABEL_EVERY_MS, tick);
}
