// The weekly sample (ADR 0162 §5): which real tasks the judges grade, and the
// judging. Every rated task is judged, and each target gets up to five unrated
// ones per ISO week, picked by the hash of the task id so the pick is stable.
// The judge's cost is capped per call.
import type { Clock } from "../../../ports/clock.ts";
import type { Ids } from "../../../ports/ids.ts";
import { resultHash } from "../domain/judge.ts";
import type { Profile } from "../domain/profile.ts";
import type { EvalsStore } from "../ports/store.ts";
import { JUDGE_TARGET, type JudgeDeps, judgeItem } from "./judge.ts";
import { weekOf } from "./scorecard.ts";

/** Unrated tasks judged per target and ISO week. */
export const PER_TARGET = 5;
/** What one sampling call may spend on judges, in total. */
export const SAMPLE_CAP_USD = 1;
/** The requester judge tasks of the sampler carry. */
export const SAMPLE_REQUESTER = "evals:judge";

const DAY_MS = 86_400_000;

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
};

/** The task and rubric pairs to judge. Rated tasks all, unrated ones up to `perTarget` per target and week. */
export function pickSample(
  tasks: SampleTask[],
  opts: { since: string; perTarget?: number },
): { taskId: string; rubric: string }[] {
  const perTarget = opts.perTarget ?? PER_TARGET;
  const eligible = tasks.filter(
    (t) =>
      t.createdAt >= opts.since &&
      t.agent !== JUDGE_TARGET &&
      !(t.requestedBy ?? "").startsWith("evals:"),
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
  store: JudgeDeps["store"] & Pick<EvalsStore, "addResult" | "sampleTasks">;
  clock: Pick<Clock, "now">;
  ids: Pick<Ids, "shortId">;
  /** The eval profile of an agent; null when it has none. */
  profile: (agent: string) => Profile | null;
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
};

/**
 * Judges the week's sample, one item at a time, and writes each grade as a row
 * of no run (`case_id` "real"). Stops when the judges have spent the cap.
 */
export async function judgeSample(
  deps: SampleDeps,
  opts: { target?: string; since?: string } = {},
): Promise<SampleReport> {
  const now = deps.clock.now();
  const since = opts.since ?? new Date(now - 7 * DAY_MS).toISOString();
  const candidates = deps.store.sampleTasks(since, opts.target);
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
    })),
    { since },
  );
  const report: SampleReport = {
    judged: 0,
    cached: 0,
    unknown: 0,
    costUsd: 0,
    capped: false,
  };
  for (const pick of picks) {
    if (report.costUsd >= SAMPLE_CAP_USD) {
      report.capped = true;
      break;
    }
    const t = byId.get(pick.taskId);
    if (!t) continue;
    // The profile dimension that names the rubric, else the rubric's own name.
    const dim =
      profileOf(t.agent)?.dimensions.find((d) => d.rubric === pick.rubric)
        ?.name ?? pick.rubric;
    const g = await judgeItem(deps, {
      taskId: t.id,
      result: t.result,
      rubric: pick.rubric,
      dim,
      requestedBy: SAMPLE_REQUESTER,
      leftUsd: SAMPLE_CAP_USD - report.costUsd,
    });
    deps.store.addResult({
      id: `er_${deps.ids.shortId()}`,
      runId: null,
      caseId: "real",
      trial: 0,
      taskId: t.id,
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
    if (g.verdict === "unknown") report.unknown++;
  }
  return report;
}
