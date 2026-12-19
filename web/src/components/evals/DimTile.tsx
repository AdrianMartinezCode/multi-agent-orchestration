import { type EvalRate, pct, tileText } from "../../evals.ts";

type Props = {
  /** The dimension's key (`success`, `rating`, …): it picks the words of the empty state. */
  dim: string;
  label: string;
  rate: EvalRate;
  /** The weekly rates, oldest first, for the sparkline. */
  weekly?: EvalRate[];
  /** `code` or `judge` when the grader is not the scorecard's own. */
  grader?: "code" | "judge";
  /** Extra facts after the interval: "2 canceled", "6 good · 2 mixed". */
  extra?: string[];
  /** A judge with fewer than 20 dev labels: not a rate yet. */
  uncalibrated?: { labels: number; needed: number; to: string };
  onLabel?: () => void;
};

const SPARK = { w: 64, h: 22 };

function Spark({ weekly, dashed }: { weekly: EvalRate[]; dashed: boolean }) {
  const pts = weekly.flatMap((r, i) =>
    r.rate === null
      ? []
      : [
          [
            weekly.length < 2
              ? SPARK.w / 2
              : (i / (weekly.length - 1)) * SPARK.w,
            SPARK.h - 2 - r.rate * (SPARK.h - 4),
          ] as const,
        ],
  );
  if (pts.length < 2) return <span className="ev-spark" aria-hidden="true" />;
  return (
    <svg
      className={`ev-spark${dashed ? " dashed" : ""}`}
      width={SPARK.w}
      height={SPARK.h}
      viewBox={`0 0 ${SPARK.w} ${SPARK.h}`}
      aria-hidden="true"
    >
      <polyline points={pts.map((p) => p.join(",")).join(" ")} />
    </svg>
  );
}

/** One dimension: the number, `x of n`, its interval, a sparkline. A rate never shows without its n. */
export function DimTile({
  dim,
  label,
  rate,
  weekly = [],
  grader,
  extra = [],
  uncalibrated,
  onLabel,
}: Props) {
  const text = tileText(rate, dim);
  const shown = rate.n >= 5 && rate.low !== null && rate.high !== null;
  return (
    <div
      className={`ev-tile${uncalibrated ? " uncalibrated" : ""}${rate.n < 5 ? " small" : ""}`}
      title={
        uncalibrated
          ? "Judge scores count as a rate only after 20 dev labels with TPR and TNR at least 0.8"
          : undefined
      }
    >
      <p className="ev-tile-key">
        <span>{label}</span>
        {grader && <span className="ev-chip">{grader}</span>}
        {uncalibrated && <span className="ev-chip dashed">uncalibrated</span>}
      </p>
      <p className="ev-tile-value">
        {uncalibrated && "~"}
        {text.value}
      </p>
      <Spark weekly={weekly} dashed={Boolean(uncalibrated)} />
      {shown && !uncalibrated && (
        <div
          className="ev-ci"
          role="img"
          aria-label={`interval ${pct(rate.low as number)} to ${pct(rate.high as number)} percent`}
        >
          <span
            className="ev-ci-range"
            style={{
              left: `${pct(rate.low as number)}%`,
              width: `${Math.max(pct(rate.high as number) - pct(rate.low as number), 1)}%`,
            }}
          />
          <span
            className="ev-ci-tick"
            style={{ left: `${pct(rate.rate as number)}%` }}
          />
        </div>
      )}
      <p className="ev-tile-sub">
        {uncalibrated ? (
          <>
            {uncalibrated.labels} of {uncalibrated.needed} labels ·{" "}
            <a
              href={uncalibrated.to}
              onClick={(e) => {
                if (!onLabel) return;
                e.preventDefault();
                onLabel();
              }}
            >
              Label
            </a>
          </>
        ) : (
          [text.sub, ...extra].join(" · ")
        )}
      </p>
    </div>
  );
}
