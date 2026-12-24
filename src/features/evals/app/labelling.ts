// The view of automatic labelling (L2): every judged item with its state, and
// which of them the dispatcher may take. The rules are in domain/labelling.ts;
// the rows are the store's.
import type { Clock } from "../../../ports/clock.ts";
import {
  type LabellingItem,
  type LabellingState,
  labellingItems,
} from "../domain/labelling.ts";
import type { EvalsStore, LabellingSettings } from "../ports/store.ts";
import { JUDGE_AGENT } from "./item.ts";

export type LabellingDeps = {
  store: Pick<
    EvalsStore,
    | "labels"
    | "judgedItems"
    | "labelJobs"
    | "taskRating"
    | "labellingSettings"
    | "labellingSpend"
  >;
  clock: Pick<Clock, "now">;
  /** The current version of a rubric; null when `evals/rubrics/` has none of that name. */
  rubricSha: (rubric: string) => string | null;
  /** Whether a run of the holdout suite made the task (ADR 0167). */
  heldOut: (taskId: string) => boolean;
  /** What a task has cost; null when there is no such task. */
  taskCost: (taskId: string) => number | null;
  /** Whether the agent is a labeller (`isLabeller`). */
  labeller: (agent: string) => boolean;
};

export const DEFAULT_LABELLING_LIMIT = 50;
export const MAX_LABELLING_LIMIT = 200;

export type LabellingView = {
  settings: LabellingSettings;
  today: { spentUsd: number; capUsd: number };
  counts: Record<LabellingState, number>;
  items: LabellingItem[];
};

export type LabellingQuery = {
  state?: LabellingState;
  rubric?: string;
  limit?: number;
  offset?: number;
};

const memo = <T>(read: (key: string) => T): ((key: string) => T) => {
  const seen = new Map<string, T>();
  return (key) => {
    if (!seen.has(key)) seen.set(key, read(key));
    return seen.get(key) as T;
  };
};

/**
 * Every judged item, of one rubric when named, in the view's order. The judge's
 * and every labeller's own tasks are not items, so neither labels the other.
 */
export function allLabellingItems(
  deps: LabellingDeps,
  rubric?: string,
): LabellingItem[] {
  const { store } = deps;
  return labellingItems({
    judged: store
      .judgedItems(rubric === undefined ? {} : { rubric })
      .filter((j) => j.agent !== JUDGE_AGENT && !deps.labeller(j.agent)),
    labels: store.labels(rubric),
    jobs: store.labelJobs(),
    rubricSha: memo(deps.rubricSha),
    heldOut: memo(deps.heldOut),
    feedback: memo((id) => store.taskRating(id)),
    cost: deps.taskCost,
  });
}

/** `GET /api/evals/labelling`. The counts cover the rubric asked for, in every state. */
export function labellingView(
  deps: LabellingDeps,
  query: LabellingQuery = {},
): LabellingView {
  const all = allLabellingItems(deps, query.rubric);
  const counts: LabellingView["counts"] = {
    queued: 0,
    working: 0,
    labelled: 0,
    needs_human: 0,
    failed: 0,
  };
  for (const item of all) counts[item.state]++;
  const settings = deps.store.labellingSettings();
  const midnight = `${new Date(deps.clock.now()).toISOString().slice(0, 10)}T00:00:00.000Z`;
  const offset = query.offset ?? 0;
  const limit = Math.min(
    query.limit ?? DEFAULT_LABELLING_LIMIT,
    MAX_LABELLING_LIMIT,
  );
  return {
    settings,
    today: {
      spentUsd: deps.store.labellingSpend(midnight),
      capUsd: settings.dailyUsd,
    },
    counts,
    items: all
      .filter((i) => query.state === undefined || i.state === query.state)
      .slice(offset, offset + limit),
  };
}

/** The queued items, the longest waiting first. */
export function dispatchable(items: readonly LabellingItem[]): LabellingItem[] {
  return items
    .filter((i) => i.state === "queued")
    .sort((a, b) => a.judgedAt.localeCompare(b.judgedAt));
}
