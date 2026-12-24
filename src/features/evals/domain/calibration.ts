// How far a judge agrees with human labels (ADR 0162 §5). Pure: the pairs are
// the latest judge verdict of each task and its resolved label on the dev
// split; PASS is the positive class.

/** A judge needs this many dev pairs before it counts as calibrated. */
export const MIN_DEV_LABELS = 20;
/** And this rate on passes (TPR) and on failures (TNR). */
export const MIN_RATE = 0.8;

/** A requester's rating of a finished task (`feedback`). */
export type FactRating = "good" | "mixed" | "bad";

/** Where the labels behind a judge's numbers came from. */
export type CalibrationBasis = "human" | "mixed" | "agent";

/** The human's labels and a caller's rating count as human; any other labeller is an agent. */
export const isHumanLabel = (by: string): boolean =>
  by === "human" || by.startsWith("feedback:");

/**
 * One calibration row, as `GET /api/evals/calibration` gives it: how a judge
 * (a rubric at one version, run by one model) agrees with the labels.
 */
export type CalibrationRow = {
  rubric: string;
  /** The git blob sha of the rubric file the judge read. */
  rubricSha: string;
  judgeModel: string;
} & Calibration;

/**
 * One judged item waiting for the human's label, as
 * `GET /api/evals/labels/queue` gives it. `feedback` is the task's rating;
 * `disagrees` is set when it points the other way from the verdict.
 */
export type LabelQueueItem = {
  taskId: string;
  agent: string;
  rubric: string;
  rubricSha: string;
  judgeModel: string;
  verdict: "pass" | "fail" | "unknown";
  reason: string | null;
  feedback: FactRating | null;
  disagrees: boolean;
  /** When the judge answered. */
  at: string;
};

export type CalibrationPair = {
  taskId: string;
  judge: "pass" | "fail" | "unknown";
  label: "pass" | "fail";
  /** Who wrote the label, and the model when an agent did. */
  by: string;
  model?: string;
};

export type Calibration = {
  /** Pairs counted: those where the judge said pass or fail. */
  n: number;
  tp: number;
  fn: number;
  tn: number;
  fp: number;
  /** Pairs where the judge said unknown; they are not in `n`. */
  unknown: number;
  /** Share of real passes the judge passed; null with no passes. */
  tpr: number | null;
  /** Share of real failures the judge failed; null with no failures. */
  tnr: number | null;
  /** Cohen's kappa; null when chance agreement is total or there are no pairs. */
  kappa: number | null;
  calibrated: boolean;
  /** The first condition that fails, null when calibrated. */
  reason: string | null;
  /** The labels of the pairs in `n`, by who wrote them. */
  humanLabels: number;
  agentLabels: number;
  /** null when `n` is 0. */
  basis: CalibrationBasis | null;
  /** The models of the agent labels in `n`. */
  agentModels: string[];
};

const rate = (hit: number, total: number): number | null =>
  total === 0 ? null : hit / total;

export function calibrate(pairs: readonly CalibrationPair[]): Calibration {
  let tp = 0;
  let fn = 0;
  let tn = 0;
  let fp = 0;
  let unknown = 0;
  let humanLabels = 0;
  let agentLabels = 0;
  const models = new Set<string>();
  for (const p of pairs) {
    if (p.judge === "unknown") {
      unknown++;
      continue;
    }
    if (p.label === "pass") p.judge === "pass" ? tp++ : fn++;
    else p.judge === "pass" ? fp++ : tn++;
    if (isHumanLabel(p.by)) humanLabels++;
    else {
      agentLabels++;
      if (p.model) models.add(p.model);
    }
  }
  const n = tp + fn + tn + fp;
  const tpr = rate(tp, tp + fn);
  const tnr = rate(tn, tn + fp);

  let kappa: number | null = null;
  if (n > 0) {
    const observed = (tp + tn) / n;
    const expected =
      ((tp + fp) / n) * ((tp + fn) / n) + ((fn + tn) / n) * ((fp + tn) / n);
    kappa = expected === 1 ? null : (observed - expected) / (1 - expected);
  }

  const reason =
    n < MIN_DEV_LABELS
      ? `n < ${MIN_DEV_LABELS}`
      : tpr === null
        ? "TPR undefined: no labelled passes"
        : tpr < MIN_RATE
          ? `TPR < ${MIN_RATE}`
          : tnr === null
            ? "TNR undefined: no labelled failures"
            : tnr < MIN_RATE
              ? `TNR < ${MIN_RATE}`
              : null;
  return {
    n,
    tp,
    fn,
    tn,
    fp,
    unknown,
    tpr,
    tnr,
    kappa,
    calibrated: reason === null,
    reason,
    humanLabels,
    agentLabels,
    basis:
      n === 0
        ? null
        : agentLabels === 0
          ? "human"
          : humanLabels === 0
            ? "agent"
            : "mixed",
    agentModels: [...models].sort(),
  };
}
