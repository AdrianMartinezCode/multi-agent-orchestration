// The statistics of evals as pure functions (ADR 0162 §6). A ratio or an
// interval is null when it has nothing to divide by.

export type Verdict = "pass" | "fail" | "unknown";

export type Interval = { low: number; high: number };

/** The 95% z value. */
const Z95 = 1.96;

/** Wilson score interval of `pass` out of `n`; null when `n` is 0. */
export function wilson(pass: number, n: number, z = Z95): Interval | null {
  if (n <= 0) return null;
  const p = pass / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

/** C(c, k) / C(n, k) as a product, for 0 <= k and k <= n. */
function chooseRatio(n: number, c: number, k: number): number {
  let ratio = 1;
  for (let i = 0; i < k; i++) ratio *= Math.max(0, c - i) / (n - i);
  return ratio;
}

/**
 * pass^k: the mean over cases with at least `k` trials of the chance that `k`
 * trials drawn from the case's `n` all pass (`c` passed). Null when no case
 * has `k` trials.
 */
export function passHatK(
  cases: { n: number; c: number }[],
  k: number,
): number | null {
  const usable = cases.filter((x) => x.n >= k);
  if (usable.length === 0) return null;
  const sum = usable.reduce((s, x) => s + chooseRatio(x.n, x.c, k), 0);
  return sum / usable.length;
}

export type Confusion = {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  /** tp / (tp + fn), null when there is no positive label. */
  tpr: number | null;
  /** tn / (tn + fp), null when there is no negative label. */
  tnr: number | null;
};

const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);

/** A judge's verdict against a human's label; `pass` is the positive class. */
export function confusion(
  pairs: { judge: Verdict; label: Verdict }[],
): Confusion {
  const c = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const { judge, label } of pairs) {
    if (judge === "unknown" || label === "unknown") continue;
    if (label === "pass") c[judge === "pass" ? "tp" : "fn"]++;
    else c[judge === "pass" ? "fp" : "tn"]++;
  }
  return {
    ...c,
    tpr: ratio(c.tp, c.tp + c.fn),
    tnr: ratio(c.tn, c.tn + c.fp),
  };
}

/** Cohen's kappa of two raters over pass and fail; null with no known pair. */
export function cohenKappa(pairs: { a: Verdict; b: Verdict }[]): number | null {
  const known = pairs.filter((p) => p.a !== "unknown" && p.b !== "unknown");
  const n = known.length;
  if (n === 0) return null;
  const agree = known.filter((p) => p.a === p.b).length / n;
  const share = (who: "a" | "b") =>
    known.filter((p) => p[who] === "pass").length / n;
  const [pa, pb] = [share("a"), share("b")];
  const chance = pa * pb + (1 - pa) * (1 - pb);
  // Both raters always said the same single verdict: they agree fully.
  if (chance === 1) return 1;
  return (agree - chance) / (1 - chance);
}

/**
 * The mean of `after - before` over paired 0/1 outcomes, with a normal
 * interval from the sample sd (0 for one pair); null with no pair.
 */
export function pairedDiff(
  pairs: { before: number; after: number }[],
  z = Z95,
): { n: number; mean: number; low: number; high: number } | null {
  const n = pairs.length;
  if (n === 0) return null;
  const diffs = pairs.map((p) => p.after - p.before);
  const mean = diffs.reduce((s, d) => s + d, 0) / n;
  const sd =
    n === 1
      ? 0
      : Math.sqrt(diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / (n - 1));
  const half = (z * sd) / Math.sqrt(n);
  return { n, mean, low: mean - half, high: mean + half };
}
