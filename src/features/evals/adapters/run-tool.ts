// `run_eval` (ADR 0162 §6, E4): starts a suite run from an agent's turn and
// answers with the run id at once, as `pnpm cli evals run` does. A turn's
// context has no task service, which the evals service needs; so the feature's
// `onStart` stores a starter built from the server's deps in the holder below.
import type { ChainContext } from "../../../core/app/chain/types.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import { applyTaskOps } from "../../../core/app/tasks.ts";
import { taskIdOf } from "../../../core/domain/task.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import { runsEvals } from "../app/field.ts";
import { lostRunMessage, runEndMessage } from "../app/run-end.ts";
import type { RunSuite } from "../app/runner.ts";
import { type EvalsService, MAX_TRIALS } from "../app/service.ts";
import { evalsService } from "./service.ts";

/** Starts a run of `target`; the id comes back at once, the run goes on in the background. */
export type RunStarter = (
  target: string,
  opts: {
    suite?: RunSuite;
    trials?: number;
    ref?: string;
    createdBy: string;
    /** The thread of the starter's task: the run's end is posted there (ADR 0168 §3). */
    replyThread?: string;
  },
) => { runId: string } | { error: string };

let starter: RunStarter | null = null;

/** Sets (or with null clears) the starter `run_eval` uses. */
export function setRunStarter(next: RunStarter | null): void {
  starter = next;
}

/** The runs this process is running, by id, each with what stops it (ADR 0168 §3). */
export const liveRuns = new Map<string, () => void>();

/**
 * Tells the task of `thread` a message from `evals:<source>` (a report's
 * verdict), in its thread so that it wakes its agent. A thread that
 * is not a task's, or a task already over, gets nothing.
 */
export function tellThread(
  deps: Pick<TaskServiceDeps, "store" | "events">,
  thread: string,
  source: string,
  message: string,
) {
  const taskId = taskIdOf(thread);
  if (!taskId) return;
  const { queued } = deps.store.transaction(() =>
    applyTaskOps(deps.store, [
      { op: "reply", taskId, from: `evals:${source}`, message },
    ]),
  );
  for (const m of queued)
    deps.events?.emit({ type: "message_queued", message: m });
}

/**
 * Tells whoever started the run how it ended, once: the wait goes in the
 * transaction that queues the message, so a task is held exactly until it has
 * something to read (ADR 0198). A thread that is no task's, such as a
 * schedule's, gets the message for the agent that started the run.
 */
export function tellStarter(
  deps: Pick<TaskServiceDeps, "store" | "events">,
  runId: string,
  message: string,
) {
  const { store } = deps;
  const queued = store.transaction(() => {
    const wait = store.evals.takeRunWait(runId);
    if (!wait) return [];
    const from = `evals:${runId}`;
    const taskId = taskIdOf(wait.thread);
    if (taskId) {
      return applyTaskOps(store, [{ op: "reply", taskId, from, message }])
        .queued;
    }
    const { thread, agent: to } = wait;
    return [
      store.enqueue({
        thread,
        from,
        to,
        kind: "reply",
        body: message,
        hops: 0,
      }),
    ];
  });
  for (const m of queued)
    deps.events?.emit({ type: "message_queued", message: m });
}

/**
 * At server start: every wait is from a server that is gone, because this one
 * has started no run yet and one process works a database (its claims are
 * re-queued the same way). So its run is over, whatever its pid says now.
 */
export function tellLostRuns(
  deps: Pick<TaskServiceDeps, "store" | "events" | "clock">,
) {
  const { evals } = deps.store;
  for (const { runId } of evals.runWaits()) {
    if (liveRuns.has(runId)) continue;
    evals.interruptRun(runId, new Date(deps.clock.now()).toISOString());
    tellStarter(deps, runId, lostRunMessage(runId, evals.getRun(runId)));
  }
}

/** A starter over the real evals service of a server. */
export function runStarterFor(
  deps: TaskServiceDeps,
  service: (deps: TaskServiceDeps) => EvalsService = evalsService,
): RunStarter {
  return (target, opts) => {
    const { replyThread, ...rest } = opts;
    const started = service(deps).startRun(target, rest);
    if ("error" in started) return started;
    liveRuns.set(started.runId, started.cancel);
    // Until its end is told, the starter's task stays open (ADR 0198).
    if (replyThread !== undefined) {
      deps.store.evals.addRunWait({
        runId: started.runId,
        thread: replyThread,
        agent: opts.createdBy,
      });
    }
    const suite = opts.suite ?? "regression";
    // The grades land in the store; the starter hears of the end as a message.
    started.done
      .then(
        (report) => runEndMessage(report, { target, suite }),
        () =>
          `Eval run ${started.runId} of ${target} (${suite}) error: its end could not be recorded. Read it with get_eval_run ${started.runId}.`,
      )
      .then((message) => {
        liveRuns.delete(started.runId);
        tellStarter(deps, started.runId, message);
      })
      // The wait is kept, so the next start tells it.
      .catch(() => {});
    return { runId: started.runId };
  };
}

const SUITES = ["regression", "capability", "holdout"] as const;
const DEFAULT_SUITE = "regression";

type RunEval = {
  kind: "run_eval";
  target: string;
  suite?: RunSuite;
  trials?: number;
  ref?: string;
};
const asRun = (a: FeatureAction) => a as unknown as RunEval;

export const RUN_EVAL: FeatureTool = {
  name: "run_eval",
  kind: "run_eval",
  description:
    "Start a run of a target's eval cases as real tasks and get its run id at once; the run goes on in the background, so read it later with get_eval_run. `target` is an agent id or team:<id>. With `ref` (a branch name or commit of this repository) the cases are read from that ref instead of the checkout, so a designer's branch can be run before it lands; the run records the ref and its commit.",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "An agent id or team:<id>" },
      suite: { type: "string", enum: [...SUITES] },
      trials: {
        type: "number",
        description: `Trials per case, 1 to ${MAX_TRIALS}`,
      },
      ref: {
        type: "string",
        description:
          "A branch or commit of this repository to read the target's cases from; the checkout by default",
      },
    },
    required: ["target"],
  },
  offered: (spec) => runsEvals(spec) !== null,
  toAction({ args }) {
    const { target, suite, trials, ref } = args;
    if (ref !== undefined && (typeof ref !== "string" || ref.trim() === "")) {
      return { error: "run_eval's 'ref' must be a non-empty string" };
    }
    if (typeof target !== "string" || target.trim() === "") {
      return { error: "run_eval needs a non-empty 'target'" };
    }
    if (
      suite !== undefined &&
      !(SUITES as readonly unknown[]).includes(suite)
    ) {
      return {
        error: `run_eval's 'suite' must be one of ${SUITES.join(", ")}`,
      };
    }
    if (
      trials !== undefined &&
      (typeof trials !== "number" ||
        !Number.isInteger(trials) ||
        trials < 1 ||
        trials > MAX_TRIALS)
    ) {
      return {
        error: `run_eval's 'trials' must be a whole number from 1 to ${MAX_TRIALS}`,
      };
    }
    const action: RunEval = {
      kind: "run_eval",
      target: target.trim(),
      ...(suite !== undefined && { suite: suite as RunSuite }),
      ...(trials !== undefined && { trials }),
      ...(typeof ref === "string" && { ref: ref.trim() }),
    };
    return { action: action as unknown as FeatureAction };
  },
  term: (action) => [
    "run_eval",
    asRun(action).target,
    asRun(action).suite ?? DEFAULT_SUITE,
  ],
  execute(action, ctx: ChainContext) {
    if (!starter) return "error: runs cannot be started from here";
    const { target, suite, trials, ref } = asRun(action);
    const started = starter(target, {
      ...(suite !== undefined && { suite }),
      ...(trials !== undefined && { trials }),
      ...(ref !== undefined && { ref }),
      createdBy: ctx.spec.id,
      replyThread: ctx.trigger.thread,
    });
    if ("error" in started) return `error: ${started.error}`;
    return `started run ${started.runId}; it goes on in the background and its end arrives as a message here, so end your turn when you have nothing else to do; read it with get_eval_run`;
  },
};

type CancelEvalRun = { kind: "cancel_eval_run"; runId: string };

/** `cancel_eval_run` (ADR 0168 §3): the agent that started a run stops it. */
export const CANCEL_EVAL_RUN: FeatureTool = {
  name: "cancel_eval_run",
  kind: "cancel_eval_run",
  description:
    "Stop a run you started: its trial in flight is canceled, the rest are skipped, and the run ends `canceled` with the trials already graded. Only the agent that started the run may cancel it, and only while this server is running it.",
  inputSchema: {
    type: "object",
    properties: {
      run_id: { type: "string", description: "The run id from run_eval" },
    },
    required: ["run_id"],
  },
  offered: (spec) => runsEvals(spec) !== null,
  toAction({ args }) {
    const { run_id: runId } = args;
    if (typeof runId !== "string" || runId.trim() === "") {
      return { error: "cancel_eval_run needs a non-empty 'run_id'" };
    }
    const action: CancelEvalRun = {
      kind: "cancel_eval_run",
      runId: runId.trim(),
    };
    return { action: action as unknown as FeatureAction };
  },
  term: (action) => [
    "cancel_eval_run",
    (action as unknown as CancelEvalRun).runId,
  ],
  execute(action, ctx: ChainContext) {
    const { runId } = action as unknown as CancelEvalRun;
    const run = ctx.approvals.store.evals.getRun(runId);
    if (!run) return `error: no run ${runId}`;
    // The gate lets the evals leads in; whose run it is stays here.
    if (run.createdBy !== ctx.spec.id) {
      return `error: run ${runId} was not started by you`;
    }
    if (run.status !== "running") {
      return `error: run ${runId} is already ${run.status}`;
    }
    const stop = liveRuns.get(runId);
    if (!stop) return `error: run ${runId} is not running on this server`;
    stop();
    return `canceling run ${runId}: its trial in flight is stopped and the rest are skipped; the end arrives as a message here`;
  },
};
