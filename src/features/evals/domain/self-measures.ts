// How well the evals team does its own job (ADR 0162 §7), as pure functions of
// rows the store already has: proposals that held up, judges that agree with the
// human, findings that became cases, and what the runs cost per week.
import { type Interval, wilson } from "./stats.ts";

/** One judge's agreement with the human's labels, as the calibration reports it. */
export type JudgeAgreement = {
  rubric: string;
  rubricSha: string;
  judgeModel: string;
  /** Pairs counted. */
  n: number;
  kappa: number | null;
};

export type SelfMeasuresInput = {
  proposals: { status: string }[];
  calibration: JudgeAgreement[];
  findings: { taskId: string }[];
  /** The `source:` task id of every case that has one. */
  caseSources: string[];
  /** Each eval run's start and own cost; never a task's cost, which rolls up to its parents. */
  runCosts: { startedAt: string; costUsd: number }[];
};

export type SelfMeasures = {
  proposals: {
    confirmed: number;
    refuted: number;
    /** confirmed / (confirmed + refuted); null until one is decided. */
    share: number | null;
    interval: Interval | null;
  };
  judge: JudgeAgreement[];
  findings: { total: number; becameCases: number };
  /** Eval spend per ISO week, oldest first. */
  spend: { week: string; costUsd: number }[];
};

/** The ISO 8601 week of a time, as `YYYY-Www`, in UTC. */
export function isoWeek(iso: string): string {
  const d = new Date(iso);
  const day = d.getUTCDay() || 7;
  // The Thursday of this week decides the year the week belongs to.
  const thursday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day),
  );
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(
    ((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7,
  );
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function selfMeasures(input: SelfMeasuresInput): SelfMeasures {
  const confirmed = input.proposals.filter(
    (p) => p.status === "confirmed",
  ).length;
  const refuted = input.proposals.filter((p) => p.status === "refuted").length;
  const decided = confirmed + refuted;
  const sources = new Set(input.caseSources);
  const spend = new Map<string, number>();
  for (const r of input.runCosts) {
    const week = isoWeek(r.startedAt);
    spend.set(week, (spend.get(week) ?? 0) + r.costUsd);
  }
  return {
    proposals: {
      confirmed,
      refuted,
      share: decided === 0 ? null : confirmed / decided,
      interval: wilson(confirmed, decided),
    },
    judge: input.calibration.map(
      ({ rubric, rubricSha, judgeModel, n, kappa }) => ({
        rubric,
        rubricSha,
        judgeModel,
        n,
        kappa,
      }),
    ),
    findings: {
      total: input.findings.length,
      becameCases: input.findings.filter((f) => sources.has(f.taskId)).length,
    },
    spend: [...spend.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, costUsd]) => ({ week, costUsd })),
  };
}
