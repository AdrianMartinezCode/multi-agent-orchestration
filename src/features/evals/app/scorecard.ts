// The scorecard read model (ADR 0162 §2): turns the facts of a target into
// weeks and pass rates. Pure; the facts come from the evals store and the
// profile says which dimensions are shown.
import { parseVerdict } from "../../../core/app/queries/verification-loop-runs.ts";
import type { TaskState } from "../../../core/domain/task.ts";
import { isFinal } from "../../../core/domain/task.ts";
import { judgeGraderParts } from "../domain/judge.ts";
import type { Profile } from "../domain/profile.ts";
import type { CalibrationBasisOf, IsCalibrated } from "../domain/run-view.ts";
import type {
  Collaboration,
  Efficiency,
  JudgeTile,
  Rate,
  Scorecard,
  ScorecardWeek,
  VersionMarker,
} from "../domain/scorecard.ts";
import { wilson } from "../domain/stats.ts";
import type {
  EvalsStore,
  SampledGrade,
  ScorecardFact,
  ScorecardScope,
} from "../ports/store.ts";
import {
  calibrationBasisLookup,
  calibrationLookup,
  calibrationRows,
} from "./labels.ts";

const TEAM = "team:";

/** `team:<id>` is a team's trees; anything else is an agent id. */
export function scopeOf(target: string): ScorecardScope {
  return target.startsWith(TEAM)
    ? { kind: "team", id: target.slice(TEAM.length) }
    : { kind: "agent", id: target };
}

/** `pass` of `n`, with its Wilson interval; null where `n` is 0. */
function rateOf(pass: number, n: number): Rate {
  const interval = wilson(pass, n);
  return {
    n,
    pass,
    rate: n === 0 ? null : pass / n,
    low: interval?.low ?? null,
    high: interval?.high ?? null,
  };
}

const mean = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((s, x) => s + x, 0) / xs.length;

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** The UTC Monday of an ISO time, as `YYYY-MM-DD`. */
export function weekOf(iso: string): string {
  const d = new Date(Date.parse(iso));
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  const monday = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() - sinceMonday,
  );
  return new Date(monday).toISOString().slice(0, 10);
}

const finished = (f: ScorecardFact) => isFinal(f.state as TaskState);

/** Wall time of a task in seconds. */
const wallSeconds = (f: ScorecardFact) =>
  (Date.parse(f.updatedAt) - Date.parse(f.createdAt)) / 1000;

/** What a verifier's word on the first try says; unknown when it is not a completed task with a verdict line. */
function verdictOf(check: NonNullable<ScorecardFact["check"]>) {
  return check.state === "completed"
    ? parseVerdict(check.result ?? undefined).verdict
    : "unknown";
}

function efficiency(facts: ScorecardFact[]): Efficiency {
  const done = facts.filter(finished);
  const completed = done.filter((f) => f.state === "completed").length;
  const cost = done.reduce((s, f) => s + f.costUsd, 0);
  return {
    costPerSuccessUsd: completed === 0 ? null : cost / completed,
    turnsPerTask: mean(done.map((f) => f.turns)),
    toolCallsPerTask: mean(done.map((f) => f.toolCalls)),
    medianWallSeconds: median(done.map(wallSeconds)),
  };
}

function collaboration(facts: ScorecardFact[]): Collaboration {
  const done = facts.filter(finished);
  const sum = (pick: (f: ScorecardFact) => number) =>
    done.reduce((s, f) => s + pick(f), 0);
  const tasks = sum((f) => f.treeSize);
  return {
    subtasksPerTask: mean(done.map((f) => f.treeSize - 1)),
    meanDepth: tasks === 0 ? null : sum((f) => f.depthSum) / tasks,
    maxDepth:
      done.length === 0 ? null : Math.max(...done.map((f) => f.maxDepth)),
    reworkPerTask: mean(done.map((f) => f.rework)),
    questionsPerTask: mean(done.map((f) => f.questions)),
    approvalsPerTask: mean(done.map((f) => f.approvals)),
  };
}

/** One bucket: the dimensions of the profile over `facts`. */
function bucket(
  week: string,
  facts: ScorecardFact[],
  dimensions: string[],
): ScorecardWeek {
  const out: ScorecardWeek = {
    week,
    tasks: facts.length,
    canceled: facts.filter((f) => f.state === "canceled").length,
  };
  for (const dim of dimensions) {
    if (dim === "success") {
      const judged = facts.filter(
        (f) => f.state === "completed" || f.state === "failed",
      );
      const pass = judged.filter((f) => f.state === "completed").length;
      out.success = {
        ...rateOf(pass, judged.length),
        failed: judged.length - pass,
      };
    } else if (dim === "rating") {
      const count = (r: string) => facts.filter((f) => f.rating === r).length;
      const auto = (r: string) =>
        facts.filter((f) => f.autoRating === r).length;
      const [good, mixed, bad] = [count("good"), count("mixed"), count("bad")];
      out.rating = {
        ...rateOf(good, good + mixed + bad),
        good,
        mixed,
        bad,
        auto: { good: auto("good"), mixed: auto("mixed"), bad: auto("bad") },
      };
    } else if (dim === "verified") {
      const known = facts
        .flatMap((f) => (f.check ? [verdictOf(f.check)] : []))
        .filter((v) => v !== "unknown");
      out.verified = rateOf(
        known.filter((v) => v === "pass").length,
        known.length,
      );
    } else if (dim === "policy") {
      const done = facts.filter(finished);
      const total = (pick: (f: ScorecardFact) => number) =>
        done.reduce((s, f) => s + pick(f), 0);
      // A gate denial is counted, not failed: the human decided that policy
      // passes when the task had no timeout, stall or retry.
      const clean = done.filter((f) => f.timeouts + f.stalls + f.retries === 0);
      out.policy = {
        ...rateOf(clean.length, done.length),
        denials: total((f) => f.denials),
        denialsPerTask:
          done.length === 0 ? null : total((f) => f.denials) / done.length,
        timeouts: total((f) => f.timeouts),
        stalls: total((f) => f.stalls),
        retries: total((f) => f.retries),
      };
    } else if (dim === "efficiency") {
      out.efficiency = efficiency(facts);
    } else if (dim === "collaboration") {
      out.collaboration = collaboration(facts);
    }
  }
  return out;
}

/** The weekly sample's judge rows of a target, and which judges are calibrated. */
export type JudgedInput = Calibrations & { grades: SampledGrade[] };

/** Which judges are calibrated, and on whose labels. */
export type Calibrations = {
  calibrated: IsCalibrated;
  basisOf?: CalibrationBasisOf;
};

/** One tile per judge dimension of the profile over `grades` (the bucket's own). */
function judgeTiles(
  profile: Profile,
  grades: SampledGrade[],
  { calibrated, basisOf }: Calibrations,
): Record<string, JudgeTile> | undefined {
  const dims = profile.dimensions.filter((d) => d.grader === "judge");
  if (dims.length === 0) return undefined;
  const tiles: Record<string, JudgeTile> = {};
  for (const d of dims) {
    const known = grades.filter(
      (g) => g.dimension === d.name && g.verdict !== "unknown",
    );
    // Every judge behind the tile must be calibrated, and some judge must be behind it.
    const all =
      known.length > 0 &&
      known.every((g) => {
        const parts = judgeGraderParts(g.grader);
        return (
          parts !== null && calibrated(parts.rubric, parts.sha, g.judgeModel)
        );
      });
    // Judges calibrated on different labels make a mixed tile.
    const bases = new Set(
      known.map((g) => {
        const parts = judgeGraderParts(g.grader);
        return parts && basisOf?.(parts.rubric, parts.sha, g.judgeModel);
      }),
    );
    const calibratedBy = bases.size > 1 ? "mixed" : [...bases][0];
    tiles[d.name] = {
      ...rateOf(known.filter((g) => g.verdict === "pass").length, known.length),
      rubric: d.rubric ?? d.name,
      calibrated: all,
      ...(all && calibratedBy && { calibratedBy }),
    };
  }
  return tiles;
}

/**
 * The scorecard of `target` from its facts: one bucket per UTC week of task
 * creation, oldest first, and the whole range as `all`. With `judged`, each
 * bucket also holds a tile per judge dimension of the profile.
 */
export function buildScorecard(
  target: string,
  profile: Profile,
  facts: ScorecardFact[],
  versions: VersionMarker[] = [],
  judged?: JudgedInput,
): Scorecard {
  const dimensions = profile.scorecard;
  const byWeek = new Map<string, ScorecardFact[]>();
  for (const f of facts) {
    const week = weekOf(f.createdAt);
    byWeek.set(week, [...(byWeek.get(week) ?? []), f]);
  }
  const gradesByWeek = new Map<string, SampledGrade[]>();
  for (const g of judged?.grades ?? []) {
    const week = weekOf(g.taskCreatedAt);
    gradesByWeek.set(week, [...(gradesByWeek.get(week) ?? []), g]);
  }
  const withTiles = (b: ScorecardWeek, grades: SampledGrade[]) => {
    const tiles = judged && judgeTiles(profile, grades, judged);
    return tiles ? { ...b, judged: tiles } : b;
  };
  const weekNames = [
    ...new Set([...byWeek.keys(), ...gradesByWeek.keys()]),
  ].sort();
  const weeks = weekNames.map((w) =>
    withTiles(
      bucket(w, byWeek.get(w) ?? [], dimensions),
      gradesByWeek.get(w) ?? [],
    ),
  );
  return {
    target,
    profile: profile.name,
    dimensions: [...dimensions],
    total: withTiles(bucket("all", facts, dimensions), judged?.grades ?? []),
    weeks,
    versions,
  };
}

/** What `scorecardFor` reads: the facts, and for the judge tiles the sample and the calibration. */
export type ScorecardReads = Pick<EvalsStore, "scorecardFacts"> &
  Partial<
    Pick<EvalsStore, "evalTaskIds" | "sampledGrades" | "labels" | "judgedItems">
  >;

/**
 * Whether a judge is calibrated, from the store's labels and judged items. It
 * does not depend on the target, so a view reads it once for all of them.
 * Undefined when the store keeps no labels or judged items.
 */
export function calibrationOf(store: ScorecardReads): Calibrations | undefined {
  const { labels, judgedItems } = store;
  if (!labels || !judgedItems) return undefined;
  const rows = calibrationRows({
    store: {
      labels: labels.bind(store),
      judgedItems: judgedItems.bind(store),
    },
  });
  return {
    calibrated: calibrationLookup(rows),
    basisOf: calibrationBasisLookup(rows),
  };
}

/** The scorecard of one agent or `team:<id>`, read from the store; `calibrated` and `basisOf` are `calibrationOf(store)` when the caller has it already. */
export function scorecardFor(
  store: ScorecardReads,
  target: string,
  profile: Profile,
  opts: {
    since?: string;
    versions?: VersionMarker[];
    /** `store.evalTaskIds()` when the caller has it already. */
    evalTasks?: readonly string[];
  } & Partial<Calibrations> = {},
): Scorecard {
  const scope = scopeOf(target);
  const facts = store.scorecardFacts(scope, opts.since, opts.evalTasks);
  const { sampledGrades } = store;
  const { calibrated, basisOf } = opts;
  const calibration = calibrated
    ? { calibrated, ...(basisOf && { basisOf }) }
    : sampledGrades
      ? calibrationOf(store)
      : undefined;
  const judged: JudgedInput | undefined =
    sampledGrades && calibration
      ? {
          grades: sampledGrades.call(store, scope, opts.since),
          ...calibration,
        }
      : undefined;
  return buildScorecard(target, profile, facts, opts.versions ?? [], judged);
}
