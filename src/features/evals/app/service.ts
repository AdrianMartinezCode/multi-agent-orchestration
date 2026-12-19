// The one evals service the CLI, the HTTP routes and the agentbus tools share
// (ADR 0162 §6): start a run and get its id at once, read one run as a grid, list
// runs. The runner does the work in the background (app/runner.ts).
import type { RunRecord, RunView } from "../domain/run-view.ts";
import { runView } from "../domain/run-view.ts";
import type { EvalsStore } from "../ports/store.ts";
import {
  type RunnerDeps,
  type RunReport,
  type RunSuite,
  startRun as startSuiteRun,
} from "./runner.ts";

export type EvalsServiceDeps = Omit<RunnerDeps, "store"> & {
  store: RunnerDeps["store"] &
    Pick<EvalsStore, "getRun" | "listRuns" | "results">;
};

export type StartOptions = {
  suite?: RunSuite;
  trials?: number;
  budgetUsd?: number;
  /** `human`, an agent or `external:<name>`. */
  createdBy: string;
};

export type EvalsService = {
  /** The run id at once; `done` settles when the last trial is graded. An error is why nothing started. */
  startRun(
    target: string,
    opts: StartOptions,
  ): { runId: string; done: Promise<RunReport> } | { error: string };
  getRun(id: string): RunView | null;
  /** Newest first. */
  listRuns(target?: string): RunRecord[];
};

const SUITES: readonly string[] = ["regression", "capability", "holdout"];
/** More trials than this per case is a mistake, not a measurement. */
export const MAX_TRIALS = 50;

/** The reads alone, for a caller that starts nothing (`evals runs` and `evals show`). */
export function runsReader(
  store: Pick<EvalsStore, "getRun" | "listRuns" | "results">,
): Pick<EvalsService, "getRun" | "listRuns"> {
  return {
    getRun(id) {
      const run = store.getRun(id);
      return run ? runView(run, store.results(id)) : null;
    },
    listRuns: (target) => store.listRuns(target),
  };
}

export function createEvalsService(deps: EvalsServiceDeps): EvalsService {
  return {
    ...runsReader(deps.store),
    startRun(target, opts) {
      if (opts.suite !== undefined && !SUITES.includes(opts.suite)) {
        return {
          error: `suite must be one of ${SUITES.join(", ")}, got '${opts.suite}'`,
        };
      }
      if (
        opts.trials !== undefined &&
        (!Number.isInteger(opts.trials) ||
          opts.trials < 1 ||
          opts.trials > MAX_TRIALS)
      ) {
        return {
          error: `trials must be a whole number from 1 to ${MAX_TRIALS}`,
        };
      }
      if (
        opts.budgetUsd !== undefined &&
        !(Number.isFinite(opts.budgetUsd) && opts.budgetUsd > 0)
      ) {
        return { error: "budget must be a number of USD above 0" };
      }
      return startSuiteRun(deps, {
        target,
        createdBy: opts.createdBy,
        ...(opts.suite !== undefined && { suite: opts.suite }),
        ...(opts.trials !== undefined && { trials: opts.trials }),
        ...(opts.budgetUsd !== undefined && { budgetUsd: opts.budgetUsd }),
      });
    },
  };
}
