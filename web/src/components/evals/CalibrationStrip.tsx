import { calibrationText, type EvalCalibrationRow } from "../../evals.ts";

/**
 * One line per judge (rubric, rubric version, model): calibrated with its
 * numbers, or what it still needs. Until then its scores are estimates.
 */
export function CalibrationStrip({ rows }: { rows: EvalCalibrationRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="ev-empty">
        No judge has answered yet, so there is nothing to calibrate.
      </p>
    );
  }
  return (
    <ul className="ev-calibration" aria-label="Judge calibration">
      {rows.map((r) => {
        const t = calibrationText(r);
        return (
          <li key={`${r.rubric}@${r.rubricSha}@${r.judgeModel}`}>
            <span className="ev-rubric">{r.rubric}</span>
            <span className="ev-run-id">
              {r.rubricSha.slice(0, 7)} · {r.judgeModel}
            </span>
            {t.calibrated ? (
              <span className="ev-chip ok">{t.text}</span>
            ) : (
              <>
                <span className="ev-chip dashed">uncalibrated</span>
                <span className="ev-calibration-need">{t.text}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
