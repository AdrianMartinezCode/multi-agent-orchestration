// What a scorecard looks like on the wire (ADR 0162 §2). The page, the CLI and
// the HTTP route share these; src/contract/evals.ts re-exports them.
import type { CalibrationBasis } from "./calibration.ts";

/** A pass rate with its Wilson 95% interval; rate, low and high are null when `n` is 0. */
export type Rate = {
  n: number;
  pass: number;
  rate: number | null;
  low: number | null;
  high: number | null;
};

/** The numbers of the `efficiency` dimension; null when no task is finished. */
export type Efficiency = {
  costPerSuccessUsd: number | null;
  turnsPerTask: number | null;
  toolCallsPerTask: number | null;
  medianWallSeconds: number | null;
};

/** The numbers of the `collaboration` dimension (leads and teams). */
export type Collaboration = {
  subtasksPerTask: number | null;
  meanDepth: number | null;
  maxDepth: number | null;
  reworkPerTask: number | null;
  questionsPerTask: number | null;
  approvalsPerTask: number | null;
};

/**
 * A judge-graded dimension over the weekly sample of real tasks: pass rate of
 * the pass and fail verdicts (unknown ones are left out), with its Wilson
 * interval. `calibrated` is false when the judge behind it has no calibration
 * that meets the bar (ADR 0162 §5); the tile is shown flagged, never hidden.
 * `calibratedBy` says whose labels calibrated it, only when `calibrated`.
 */
export type JudgeTile = Rate & {
  rubric: string;
  calibrated: boolean;
  calibratedBy?: CalibrationBasis;
};

/** One bucket of a scorecard: an ISO week (its Monday, `YYYY-MM-DD`, UTC) or `all`. */
export type ScorecardWeek = {
  week: string;
  /** Every scored task created in the bucket, open ones and canceled ones included. */
  tasks: number;
  /** Canceled tasks: shown apart, out of the success rate. */
  canceled: number;
  success?: Rate & { failed: number };
  /**
   * Explicit ratings only. `auto` counts the tasks whose only rating is one read
   * from the human's reaction (ADR 0172); it never enters the rate.
   */
  rating?: Rate & {
    good: number;
    mixed: number;
    bad: number;
    auto: { good: number; mixed: number; bad: number };
  };
  verified?: Rate;
  /** Passes when the task had no timeout, stall or retry; gate denials are only counted. */
  policy?: Rate & {
    denials: number;
    /** Denials over finished tasks; null when none finished. */
    denialsPerTask: number | null;
    timeouts: number;
    stalls: number;
    retries: number;
  };
  efficiency?: Efficiency;
  collaboration?: Collaboration;
  /** One tile per judge dimension of the profile, by dimension name; present when the sample is read. */
  judged?: Record<string, JudgeTile>;
};

/** A git commit that touched the target's folder. */
export type VersionMarker = { sha: string; date: string; subject: string };

export type Scorecard = {
  /** An agent id, or `team:<id>`. */
  target: string;
  /** The eval profile that chose the dimensions. */
  profile: string;
  /** The scorecard dimensions of the profile, in its order. */
  dimensions: string[];
  /** The whole range, as the week `all`. */
  total: ScorecardWeek;
  /** Oldest first. */
  weeks: ScorecardWeek[];
  versions: VersionMarker[];
};

export type ScorecardsView = {
  since: string | null;
  bucket: "week";
  scorecards: Scorecard[];
  /** Profile files that did not load, as the agent-config loader reports them. */
  errors: { file: string; field: string | null; problem: string }[];
};
