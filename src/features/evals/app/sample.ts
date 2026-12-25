// The weekly sample (ADR 0162 §5): which real tasks the judges grade, and the
// judging. Every rated task is judged, and each target gets up to five unrated
// ones per ISO week, picked by the hash of the task id so the pick is stable.
// Stale pairs (judged, but not at the rubric's version of today) are judged
// again (ADR 0183). A call's judge cost and new judge tasks are capped.
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import { judgeGraderParts, resultHash } from "../domain/judge.ts";
import type { Profile } from "../domain/profile.ts";
import type {
  EvalsStore,
  RealJudgeRow,
  SampleCandidate,
} from "../ports/store.ts";
import { isLabeller } from "./item.ts";
import {
  JUDGE_BUDGET_USD,
  JUDGE_TARGET,
  type JudgeDeps,
  judgeItem,
} from "./judge.ts";
import { weekOf } from "./scorecard.ts";

/** Unrated tasks judged per target and ISO week. */
export const PER_TARGET = 5;
/** What one sampling call may spend on judges, in total. */
export const SAMPLE_CAP_USD = 1;
/**
 * How many judge tasks one sampling call may make, unless it says otherwise. A
 * judge on a subscription costs $0, so the dollar cap alone never stops it.
 */
export const SAMPLE_MAX_ITEMS = 40;
/** The requester judge tasks of the sampler carry. */
export const SAMPLE_REQUESTER = "evals:judge";

const DAY_MS = 86_400_000;
/** Sums of cents drift in floating point; the cap is met within this. */
const CAP_EPSILON = 1e-9;

export type SampleTask = {
  id: string;
  agent: string;
  team?: string | null;
  createdAt: string;
  /** The task has feedback. */
  rated: boolean;
  /** The `rubrics:` of the agent's eval profile. */
  profileRubrics: string[];
  requestedBy?: string;
  /** The task's agent labels judged items, so it is never judged. */
  labeller?: boolean;
};

/** No sample judges the tasks of the judge, of a labeller or of an eval run. */
function judgeable(
  t: Pick<SampleTask, "agent" | "requestedBy" | "labeller">,
): boolean {
  return (
    t.agent !== JUDGE_TARGET &&
    !t.labeller &&
    !(t.requestedBy ?? "").startsWith("evals:")
  );
}

/** The task and rubric pairs to judge. Rated tasks all, unrated ones up to `perTarget` per target and week. */
export function pickSample(
  tasks: SampleTask[],
  opts: { since: string; perTarget?: number },
): { taskId: string; rubric: string }[] {
  const perTarget = opts.perTarget ?? PER_TARGET;
  const eligible = tasks.filter(
    (t) => t.createdAt >= opts.since && judgeable(t),
  );
  const picked = eligible.filter((t) => t.rated);
  const buckets = new Map<string, SampleTask[]>();
  for (const t of eligible.filter((t) => !t.rated)) {
    const key = `${t.agent}\0${weekOf(t.createdAt)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), t]);
  }
  for (const bucket of buckets.values()) {
    picked.push(
      ...[...bucket]
        .sort((a, b) => resultHash(a.id).localeCompare(resultHash(b.id)))
        .slice(0, perTarget),
    );
  }
  return picked
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1),
    )
    .flatMap((t) =>
      t.profileRubrics.map((rubric) => ({ taskId: t.id, rubric })),
    );
}

export type SampleDeps = JudgeDeps & {
  store: JudgeDeps["store"] &
    Pick<EvalsStore, "addResult" | "sampleTasks" | "realJudgeRows">;
  clock: Pick<Clock, "now">;
  ids: Pick<Ids, "shortId">;
  /** The eval profile of an agent; null when it has none. */
  profile: (agent: string) => Profile | null;
  /** Whether the agent is a labeller (`isLabeller`); by its id alone without it. */
  labeller?: (agent: string) => boolean;
  /** Judge tasks running at once; one by default (ADR 0168 §7). */
  parallel?: number;
};

export type SampleReport = {
  /** Items graded, cached ones included. */
  judged: number;
  cached: number;
  /** Items whose verdict is unknown (they are retried by the next sample). */
  unknown: number;
  costUsd: number;
  /** The cap was reached before every picked item was judged. */
  capped: boolean;
  /** New judge tasks made. */
  created: number;
  /** The item limit stopped the call with picks left. */
  limited: boolean;
};

/** One task to judge by one rubric, written under one dimension. */
type ItemPick = { task: SampleCandidate; rubric: string; dim: string };

const isLabellerAgent = (deps: SampleDeps, agent: string) =>
  deps.labeller?.(agent) ?? isLabeller(agent, null);

/** The pairs `pickSample` takes from the tasks created since `since`. */
function periodPicks(
  deps: SampleDeps,
  since: string,
  target?: string,
): ItemPick[] {
  const candidates = deps.store.sampleTasks(since, target);
  const profiles = new Map<string, Profile | null>();
  const profileOf = (agent: string) => {
    if (!profiles.has(agent)) profiles.set(agent, deps.profile(agent));
    return profiles.get(agent) ?? null;
  };
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const picks = pickSample(
    candidates.map((c) => ({
      id: c.id,
      agent: c.agent,
      team: c.team,
      createdAt: c.createdAt,
      rated: c.rated,
      requestedBy: c.requestedBy,
      profileRubrics: profileOf(c.agent)?.rubrics ?? [],
      labeller: isLabellerAgent(deps, c.agent),
    })),
    { since },
  );
  return picks.flatMap(({ taskId, rubric }) => {
    const task = byId.get(taskId);
    if (!task) return [];
    // The profile dimension that names the rubric, else the rubric's own name.
    const dim =
      profileOf(task.agent)?.dimensions.find((d) => d.rubric === rubric)
        ?.name ?? rubric;
    return [{ task, rubric, dim }];
  });
}

/**
 * The pairs judged before whose newest verdict at the rubric's current version
 * is missing or `unknown` (ADR 0183). The rubric is the stored grader's, the
 * dimension the one of the pair's newest row.
 */
function stalePicks(deps: SampleDeps, target?: string): ItemPick[] {
  // Per task, then per rubric; the rows come oldest first.
  const judged = new Map<string, Map<string, RealJudgeRow[]>>();
  for (const row of deps.store.realJudgeRows()) {
    const parts = judgeGraderParts(row.grader);
    if (!parts) continue;
    const pairs = judged.get(row.taskId) ?? new Map<string, RealJudgeRow[]>();
    const rows = pairs.get(parts.rubric) ?? [];
    judged.set(row.taskId, pairs.set(parts.rubric, [...rows, row]));
  }
  return deps.store
    .sampleTasks("", target)
    .filter((t) =>
      judgeable({ ...t, labeller: isLabellerAgent(deps, t.agent) }),
    )
    .flatMap((task) =>
      [...(judged.get(task.id) ?? [])].flatMap(([rubric, rows]) => {
        const current = deps.judge.rubric(rubric);
        if (!current) return [];
        const atCurrent = rows
          .filter((r) => judgeGraderParts(r.grader)?.sha === current.sha)
          .at(-1);
        if (atCurrent && atCurrent.verdict !== "unknown") return [];
        const { dimension } = rows.at(-1) as RealJudgeRow;
        return [{ task, rubric, dim: dimension }];
      }),
    );
}

/**
 * Judges the picks, up to `parallel` at a time, and writes each grade as a row
 * of no run (`case_id` "real"). Stops when the judges have spent the cap,
 * counting what the ones still running may spend, or when `maxItems` judge
 * tasks were made, counting the running ones as made.
 */
async function judgePicks(
  deps: SampleDeps,
  picks: ItemPick[],
  maxItems: number,
): Promise<SampleReport> {
  const report: SampleReport = {
    judged: 0,
    cached: 0,
    unknown: 0,
    costUsd: 0,
    capped: false,
    created: 0,
    limited: false,
  };
  // Up to `parallel` judge tasks run at once. Each one in flight may still
  // spend its whole budget, so a new one starts only while what is spent plus
  // what the running ones may spend is under the cap.
  const parallel = Math.max(1, Math.floor(deps.parallel ?? 1));
  let inflight = 0;
  let next = 0;
  let stopped = false;
  const waiting: (() => void)[] = [];
  const wake = () => {
    for (const w of waiting.splice(0)) w();
  };
  const reserved = () => report.costUsd + inflight * JUDGE_BUDGET_USD;
  const spentOut = () => reserved() >= SAMPLE_CAP_USD - CAP_EPSILON;
  // A running item may yet turn out to need no task (cached, refused).
  const full = () => report.created + inflight >= maxItems;

  const judgeOne = async ({ task, rubric, dim }: ItemPick) => {
    const g = await judgeItem(deps, {
      taskId: task.id,
      result: task.result,
      rubric,
      dim,
      requestedBy: SAMPLE_REQUESTER,
      leftUsd: SAMPLE_CAP_USD - reserved() + JUDGE_BUDGET_USD,
    });
    deps.store.addResult({
      id: `er_${deps.ids.shortId()}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId: task.id,
      dimension: g.dim,
      verdict: g.verdict,
      value: g.value ?? null,
      grader: g.grader,
      reason: g.reason,
      createdAt: new Date(deps.clock.now()).toISOString(),
      judgeModel: g.judgeModel,
      resultHash: g.resultHash,
    });
    report.judged++;
    report.costUsd += g.costUsd;
    if (g.cached) report.cached++;
    if (g.created) report.created++;
    if (g.verdict === "unknown") report.unknown++;
  };

  const worker = async () => {
    while (!stopped && next < picks.length) {
      if (spentOut() || full()) {
        if (inflight === 0) {
          if (spentOut()) report.capped = true;
          else report.limited = true;
          stopped = true;
          wake();
          return;
        }
        await new Promise<void>((resolve) => waiting.push(resolve));
        continue;
      }
      const pick = picks[next++] as (typeof picks)[number];
      inflight++;
      try {
        await judgeOne(pick);
      } finally {
        inflight--;
        wake();
      }
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  return report;
}

/**
 * Judges real tasks. `stale` judges the stale pairs alone, `since` the sample
 * of that period alone; with neither, the last week's sample and then the stale
 * pairs, under one cap. It makes at most `maxItems` judge tasks.
 */
export async function judgeSample(
  deps: SampleDeps,
  opts: {
    target?: string;
    since?: string;
    stale?: boolean;
    maxItems?: number;
  } = {},
): Promise<SampleReport> {
  const since =
    opts.since ?? new Date(deps.clock.now() - 7 * DAY_MS).toISOString();
  const period = opts.stale ? [] : periodPicks(deps, since, opts.target);
  const stale =
    opts.stale || opts.since === undefined ? stalePicks(deps, opts.target) : [];
  const key = (p: ItemPick) => `${p.task.id}\0${p.rubric}`;
  const picked = new Set(period.map(key));
  return judgePicks(
    deps,
    [...period, ...stale.filter((p) => !picked.has(key(p)))],
    opts.maxItems ?? SAMPLE_MAX_ITEMS,
  );
}
