// Labels, the queue of judged items that still need one, and the calibration of
// each judge against them (ADR 0162 §5). The rules are in domain/calibration.ts
// and domain/judge.ts; the rows are the store's.
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import {
  type CalibrationPair,
  type CalibrationRow,
  calibrate,
  isHumanLabel,
  type LabelQueueItem,
} from "../domain/calibration.ts";
import { cutMiddle, type Split, splitOf } from "../domain/judge.ts";
import type { CalibrationBasisOf, IsCalibrated } from "../domain/run-view.ts";
import type { EvalsStore, ResolvedLabel } from "../ports/store.ts";

const judgeKey = (rubric: string, sha: string, model: string): string =>
  [rubric, sha, model].join("\0");

/** Whether a judge (rubric, version, model) is calibrated, from the rows of `calibrationRows`. */
export function calibrationLookup(rows: CalibrationRow[]): IsCalibrated {
  const calibrated = new Set(
    rows
      .filter((r) => r.calibrated)
      .map((r) => judgeKey(r.rubric, r.rubricSha, r.judgeModel)),
  );
  return (rubric, sha, model) => calibrated.has(judgeKey(rubric, sha, model));
}

/** Whose labels calibrated a judge, from the same rows. */
export function calibrationBasisLookup(
  rows: CalibrationRow[],
): CalibrationBasisOf {
  const basis = new Map(
    rows
      .filter((r) => r.calibrated)
      .map((r) => [judgeKey(r.rubric, r.rubricSha, r.judgeModel), r.basis]),
  );
  return (rubric, sha, model) =>
    basis.get(judgeKey(rubric, sha, model)) ?? undefined;
}

export type LabelDeps = {
  store: Pick<
    EvalsStore,
    "addLabel" | "labels" | "judgedItems" | "taskRating" | "taskExists"
  >;
  ids: Pick<Ids, "uuid">;
  clock: Pick<Clock, "now">;
  /** Whether `evals/rubrics/` has a rubric of this name. */
  hasRubric: (name: string) => boolean;
};

/** A label that cannot be written; `field` names the input that is wrong. */
export class LabelError extends Error {
  constructor(
    readonly field: "task_id" | "rubric" | "verdict",
    message: string,
  ) {
    super(message);
  }
}

export const DEFAULT_QUEUE_LIMIT = 50;

/** Writes the label of `by` for one task and rubric; answers with the task's split. */
export function recordLabel(
  deps: LabelDeps,
  label: {
    taskId: string;
    rubric: string;
    verdict: "pass" | "fail";
    by: string;
  },
): { split: Split } {
  if (label.verdict !== "pass" && label.verdict !== "fail") {
    throw new LabelError("verdict", "verdict must be pass or fail");
  }
  if (!deps.hasRubric(label.rubric)) {
    throw new LabelError("rubric", `rubric: no rubric ${label.rubric}`);
  }
  if (!deps.store.taskExists(label.taskId)) {
    throw new LabelError("task_id", `task_id: no task ${label.taskId}`);
  }
  const split = splitOf(label.taskId);
  deps.store.addLabel({
    id: deps.ids.uuid(),
    taskId: label.taskId,
    rubric: label.rubric,
    verdict: label.verdict,
    by: label.by,
    split,
    at: new Date(deps.clock.now()).toISOString(),
  });
  return { split };
}

// The task's rating points the other way from the judge's verdict. It speaks
// for the whole result, so it only counts against the `overall` rubric.
const disagrees = (
  rubric: string,
  verdict: LabelQueueItem["verdict"],
  feedback: LabelQueueItem["feedback"],
): boolean =>
  rubric === "overall" &&
  ((feedback === "good" && verdict === "fail") ||
    (feedback === "bad" && verdict === "pass"));

/**
 * Judged items the human has not labelled. Where the judge and the task's
 * feedback disagree come first, then the newest. A label by feedback or by an
 * agent does not take an item out: only the human's does.
 */
export function labelQueue(
  deps: LabelDeps,
  limit = DEFAULT_QUEUE_LIMIT,
): LabelQueueItem[] {
  return waiting(deps.store).slice(0, limit);
}

type QueueStore = Pick<EvalsStore, "labels" | "judgedItems" | "taskRating">;

/** The judged items the human has not labelled, in the store's order. */
function unlabelled(store: Pick<QueueStore, "labels" | "judgedItems">) {
  const humans = new Set(
    store
      .labels()
      .filter((l) => l.by === "human")
      .map((l) => `${l.taskId}\0${l.rubric}`),
  );
  return store
    .judgedItems({})
    .filter((j) => !humans.has(`${j.taskId}\0${j.rubric}`));
}

/** How many items `labelQueue` holds, without reading any task's rating. */
export function labelCount(deps: {
  store: Pick<QueueStore, "labels" | "judgedItems">;
}): number {
  return unlabelled(deps.store).length;
}

/** Every item `labelQueue` holds, in its order. */
function waiting(store: QueueStore): LabelQueueItem[] {
  const ratings = new Map<string, LabelQueueItem["feedback"]>();
  const items: LabelQueueItem[] = [];
  for (const j of unlabelled(store)) {
    if (!ratings.has(j.taskId)) {
      ratings.set(j.taskId, store.taskRating(j.taskId));
    }
    const feedback = ratings.get(j.taskId) ?? null;
    items.push({
      taskId: j.taskId,
      agent: j.agent,
      rubric: j.rubric,
      rubricSha: j.rubricSha,
      judgeModel: j.judgeModel,
      verdict: j.verdict,
      reason: j.reason,
      feedback,
      disagrees: disagrees(j.rubric, j.verdict, feedback),
      at: j.at,
    });
  }
  return items.sort(
    (a, b) =>
      Number(b.disagrees) - Number(a.disagrees) || b.at.localeCompare(a.at),
  );
}

export const QUEUE_VIEW_DEFAULT = 10;
export const QUEUE_VIEW_MAX = 50;
const REASON_CAP = 300;

export type LabelQueueView = {
  /** Items waiting for the human's label. */
  total: number;
  /** Waiting items per rubric, most first; `disagreeing` is those the task's rating contradicts. */
  byRubric: { rubric: string; count: number; disagreeing: number }[];
  /** The longest waiting ones, oldest first. */
  oldest: {
    taskId: string;
    agent: string;
    rubric: string;
    verdict: LabelQueueItem["verdict"];
    reason: string | null;
    feedback: LabelQueueItem["feedback"];
    disagrees: boolean;
    at: string;
  }[];
};

/**
 * What the evals team reads of the label queue (ADR 0168 §6): counts by rubric
 * and the oldest items. `hidden` names the tasks left out whole, so a trial of
 * a held-out run is neither counted nor listed (ADR 0167).
 */
export function labelQueueView(
  deps: { store: QueueStore },
  opts: { limit?: number; hidden: (taskId: string) => boolean },
): LabelQueueView {
  const items = waiting(deps.store).filter((i) => !opts.hidden(i.taskId));
  const rubrics = new Map<string, { count: number; disagreeing: number }>();
  for (const i of items) {
    const r = rubrics.get(i.rubric) ?? { count: 0, disagreeing: 0 };
    r.count++;
    if (i.disagrees) r.disagreeing++;
    rubrics.set(i.rubric, r);
  }
  const oldest = [...items]
    .sort((a, b) => a.at.localeCompare(b.at) || (a.taskId < b.taskId ? -1 : 1))
    .slice(0, opts.limit ?? QUEUE_VIEW_DEFAULT)
    .map((i) => ({
      taskId: i.taskId,
      agent: i.agent,
      rubric: i.rubric,
      verdict: i.verdict,
      reason: i.reason === null ? null : cutMiddle(i.reason, REASON_CAP),
      feedback: i.feedback,
      disagrees: i.disagrees,
      at: i.at,
    }));
  return {
    total: items.length,
    byRubric: [...rubrics]
      .map(([rubric, r]) => ({ rubric, ...r }))
      .sort((a, b) => b.count - a.count || a.rubric.localeCompare(b.rubric)),
    oldest,
  };
}

/**
 * One row per rubric, rubric version and judge model that has judged
 * anything: the judge's latest verdict of each task against the task's label,
 * on the dev split only. In order: the human's label, then the user's rating
 * (`overall` only), then an agent's label. The first two pair with every rubric
 * version; an agent's pairs only with the version it was made against.
 */
export function calibrationRows(
  deps: { store: Pick<EvalsStore, "labels" | "judgedItems"> },
  rubric?: string,
): CalibrationRow[] {
  const dev = new Map<string, ResolvedLabel>();
  for (const l of deps.store.labels(rubric)) {
    if (l.split === "dev") dev.set(`${l.taskId}\0${l.rubric}`, l);
  }
  const groups = new Map<
    string,
    {
      rubric: string;
      rubricSha: string;
      judgeModel: string;
      pairs: CalibrationPair[];
    }
  >();
  for (const j of deps.store.judgedItems(
    rubric === undefined ? {} : { rubric },
  )) {
    const key = [j.rubric, j.rubricSha, j.judgeModel].join("\0");
    let group = groups.get(key);
    if (!group) {
      group = {
        rubric: j.rubric,
        rubricSha: j.rubricSha,
        judgeModel: j.judgeModel,
        pairs: [],
      };
      groups.set(key, group);
    }
    const found = dev.get(`${j.taskId}\0${j.rubric}`);
    // `rating` is set only behind an agent's label, so it wins over that one.
    const label =
      found?.rating ??
      (found && (isHumanLabel(found.by) || found.rubricSha === j.rubricSha)
        ? found
        : undefined);
    if (label) {
      group.pairs.push({
        taskId: j.taskId,
        judge: j.verdict,
        label: label.verdict,
        by: label.by,
        ...(label.model && { model: label.model }),
      });
    }
  }
  return [...groups.values()]
    .map(({ pairs, ...id }) => ({ ...id, ...calibrate(pairs) }))
    .sort(
      (a, b) =>
        a.rubric.localeCompare(b.rubric) ||
        a.rubricSha.localeCompare(b.rubricSha) ||
        a.judgeModel.localeCompare(b.judgeModel),
    );
}
