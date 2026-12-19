// The scorecard read model (ADR 0162 §2): turns the facts of a target into
// weeks and pass rates. Pure; the facts come from the evals store and the
// profile says which dimensions are shown.
import { parseVerdict } from "../../../core/app/queries/verification-loop-runs.ts";
import type { TaskState } from "../../../core/domain/task.ts";
import { isFinal } from "../../../core/domain/task.ts";
import type { Profile } from "../domain/profile.ts";
import type {
  Collaboration,
  Efficiency,
  Rate,
  Scorecard,
  ScorecardWeek,
  VersionMarker,
} from "../domain/scorecard.ts";
import { wilson } from "../domain/stats.ts";
import type {
  EvalsStore,
  ScorecardFact,
  ScorecardScope,
} from "../ports/store.ts";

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
      const [good, mixed, bad] = [count("good"), count("mixed"), count("bad")];
      out.rating = {
        ...rateOf(good, good + mixed + bad),
        good,
        mixed,
        bad,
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
      const clean = done.filter(
        (f) => f.timeouts + f.stalls + f.retries === 0,
      );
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

/**
 * The scorecard of `target` from its facts: one bucket per UTC week of task
 * creation, oldest first, and the whole range as `all`.
 */
export function buildScorecard(
  target: string,
  profile: Profile,
  facts: ScorecardFact[],
  versions: VersionMarker[] = [],
): Scorecard {
  const dimensions = profile.scorecard;
  const byWeek = new Map<string, ScorecardFact[]>();
  for (const f of facts) {
    const week = weekOf(f.createdAt);
    byWeek.set(week, [...(byWeek.get(week) ?? []), f]);
  }
  const weeks = [...byWeek.keys()]
    .sort()
    .map((w) => bucket(w, byWeek.get(w) as ScorecardFact[], dimensions));
  return {
    target,
    profile: profile.name,
    dimensions: [...dimensions],
    total: bucket("all", facts, dimensions),
    weeks,
    versions,
  };
}

/** The scorecard of one agent or `team:<id>`, read from the store. */
export function scorecardFor(
  store: Pick<EvalsStore, "scorecardFacts">,
  target: string,
  profile: Profile,
  opts: { since?: string; versions?: VersionMarker[] } = {},
): Scorecard {
  const facts = store.scorecardFacts(scopeOf(target), opts.since);
  return buildScorecard(target, profile, facts, opts.versions ?? []);
}
