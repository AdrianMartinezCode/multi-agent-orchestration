// `run_eval` (ADR 0162 §6, E4): starts a suite run from an agent's turn and
// answers with the run id at once, as `pnpm cli evals run` does. A turn's
// context has no task service, which the evals service needs; so the feature's
// `onStart` stores a starter built from the server's deps in the holder below.
import type { ChainContext } from "../../../core/app/chain/types.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import type { FeatureAction, FeatureTool } from "../../types.ts";
import { runsEvals } from "../app/field.ts";
import type { RunSuite } from "../app/runner.ts";
import { MAX_TRIALS } from "../app/service.ts";
import { evalsService } from "./service.ts";

/** Starts a run of `target`; the id comes back at once, the run goes on in the background. */
export type RunStarter = (
  target: string,
  opts: {
    suite?: RunSuite;
    trials?: number;
    ref?: string;
    createdBy: string;
  },
) => { runId: string } | { error: string };

let starter: RunStarter | null = null;

/** Sets (or with null clears) the starter `run_eval` uses. */
export function setRunStarter(next: RunStarter | null): void {
  starter = next;
}

/** A starter over the real evals service of a server. */
export function runStarterFor(deps: TaskServiceDeps): RunStarter {
  return (target, opts) => {
    const started = evalsService(deps).startRun(target, opts);
    if ("error" in started) return started;
    // The grades land in the store; nobody in this turn waits for them.
    started.done.catch(() => {});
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
    });
    if ("error" in started) return `error: ${started.error}`;
    return `started run ${started.runId}; it goes on in the background, read it with get_eval_run`;
  },
};
