// The one evals service the CLI, the HTTP routes and the agentbus tools share
// (ADR 0162 §6): start a run and get its id at once, read one run as a grid, list
// runs. The runner does the work in the background (app/runner.ts).
import type { RunRecord, RunView } from "../domain/run-view.ts";
import { runView } from "../domain/run-view.ts";
import type { EvalsStore } from "../ports/store.ts";
import {
  calibrationBasisLookup,
  calibrationLookup,
  calibrationRows,
} from "./labels.ts";
import {
  type RunnerDeps,
  type RunReport,
  type RunSuite,
  startRun as startSuiteRun,
} from "./runner.ts";
import { judgeSample, type SampleDeps, type SampleReport } from "./sample.ts";

export type EvalsServiceDeps = Omit<RunnerDeps, "store"> & {
  store: RunnerDeps["store"] &
    Pick<
      EvalsStore,
      "getRun" | "listRuns" | "results" | "sampleTasks" | "realJudgeRows"
    >;
  /** The eval profile of an agent, for the weekly sample; none judges nothing. */
  profile?: SampleDeps["profile"];
  /** Which agents label judged items; the weekly sample leaves their tasks out. */
  labeller?: SampleDeps["labeller"];
  /** Judge tasks the weekly sample runs at once (ADR 0168 §7); one by default. */
  parallel?: number;
};

export type StartOptions = {
  suite?: RunSuite;
  trials?: number;
  budgetUsd?: number;
  /** A git ref of the server repository to read the target's cases from (ADR 0168 §2). */
  ref?: string;
  /** `human`, an agent or `external:<name>`. */
  createdBy: string;
};

export type EvalsService = {
  /**
   * The run id at once; `done` settles when the last trial is graded; `cancel`
   * stops it (ADR 0168 §3). An error is why nothing started.
   */
  startRun(
    target: string,
    opts: StartOptions,
  ):
    | { runId: string; done: Promise<RunReport>; cancel: () => void }
    | { error: string };
  getRun(id: string): RunView | null;
  /** Newest first. */
  listRuns(target?: string): RunRecord[];
  /**
   * Judges the week's sample of real tasks (rated ones and up to 5 per target),
   * then the stale pairs; `since` (an ISO time) judges that period alone, and
   * `stale` the stale pairs alone. One call makes at most `maxItems` judge
   * tasks (`SAMPLE_MAX_ITEMS` without it).
   */
  judgeSample(opts: {
    target?: string;
    since?: string;
    stale?: boolean;
    maxItems?: number;
  }): Promise<SampleReport | { error: string }>;
};

const SUITES: readonly string[] = ["regression", "capability", "holdout"];
/** More trials than this per case is a mistake, not a measurement. */
export const MAX_TRIALS = 50;

/** The reads alone, for a caller that starts nothing (`evals runs` and `evals show`). */
export function runsReader(
  store: Pick<EvalsStore, "getRun" | "listRuns" | "results"> &
    Partial<Pick<EvalsStore, "labels" | "judgedItems">>,
): Pick<EvalsService, "getRun" | "listRuns"> {
  const { labels, judgedItems } = store;
  return {
    getRun(id) {
      const run = store.getRun(id);
      if (!run) return null;
      // Judge grades carry whether their judge is calibrated; a store that cannot say flags them all.
      const rows =
        labels && judgedItems
          ? calibrationRows({
              store: {
                labels: labels.bind(store),
                judgedItems: judgedItems.bind(store),
              },
            })
          : [];
      return runView(
        run,
        store.results(id),
        calibrationLookup(rows),
        calibrationBasisLookup(rows),
      );
    },
    listRuns: (target) => store.listRuns(target),
  };
}

export function createEvalsService(deps: EvalsServiceDeps): EvalsService {
  return {
    ...runsReader(deps.store),
    async judgeSample(opts) {
      if (!deps.judge) return { error: "no judge is configured" };
      return judgeSample(
        {
          store: deps.store,
          tasks: deps.tasks,
          judge: deps.judge,
          ...(deps.judgeTimeoutMs !== undefined && {
            judgeTimeoutMs: deps.judgeTimeoutMs,
          }),
          clock: deps.clock,
          ids: deps.ids,
          profile: deps.profile ?? (() => null),
          ...(deps.labeller && { labeller: deps.labeller }),
          ...(deps.parallel !== undefined && { parallel: deps.parallel }),
        },
        opts,
      );
    },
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
        ...(opts.ref !== undefined && { ref: opts.ref }),
      });
    },
  };
}
