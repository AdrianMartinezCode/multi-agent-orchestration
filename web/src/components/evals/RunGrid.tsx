import { useState } from "react";
import {
  caseChangeText,
  type EvalRunView,
  gradeWord,
  humanChecked,
  isJudgeGrader,
  type PairedChange,
  TRIAL_WORD,
} from "../../evals.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";

type Props = {
  view: EvalRunView;
  /** The change against the earlier run; null for a first run. */
  change: PairedChange | null;
  /** The earlier run's id, for the Before column. */
  beforeId?: string | undefined;
  onOpen: (r: Route) => void;
};

/**
 * One run as cases by trials. A cell is a button: it opens the checks of that
 * trial below the grid, with the reasons and a link to the trial's task. A word
 * always goes with the glyph; colour only repeats it.
 */
export function RunGrid({ view, change, beforeId, onOpen }: Props) {
  const k = view.run.trials;
  const [open, setOpen] = useState<{ caseId: string; trial: number } | null>(
    null,
  );
  const shown = open
    ? view.cases
        .find((c) => c.caseId === open.caseId)
        ?.trials.find((t) => t.trial === open.trial)
    : undefined;
  const trials = Array.from({ length: k }, (_, i) => i + 1);
  return (
    <div className="ev-run-grid-box">
      <div className="mx-table-wrap">
        <table className="mx-table ev-run-grid" aria-label="Cases by trials">
          <thead>
            <tr>
              <th scope="col">Case</th>
              {trials.map((n) => (
                <th key={n} scope="col">
                  Trial {n}
                </th>
              ))}
              <th scope="col" className="num">
                pass^{k}
              </th>
              {beforeId && <th scope="col">Before ({beforeId})</th>}
            </tr>
          </thead>
          <tbody>
            {view.cases.map((c) => (
              <tr key={c.caseId}>
                <th scope="row" className="ev-case">
                  {c.caseId}
                </th>
                {trials.map((n) => {
                  const t = c.trials.find((x) => x.trial === n);
                  if (!t) {
                    return (
                      <td key={n} className="ev-cell-none">
                        —
                      </td>
                    );
                  }
                  const on = open?.caseId === c.caseId && open.trial === n;
                  return (
                    <td key={n}>
                      <button
                        type="button"
                        className={`ev-trial ${t.verdict}${on ? " on" : ""}`}
                        aria-expanded={on}
                        aria-controls="ev-run-panel"
                        onClick={() =>
                          setOpen(on ? null : { caseId: c.caseId, trial: n })
                        }
                      >
                        {TRIAL_WORD[t.verdict]}
                      </button>
                    </td>
                  );
                })}
                <td className="num">{c.n === 0 ? "—" : `${c.c} of ${c.n}`}</td>
                {beforeId && <td>{caseChangeText(change?.cases[c.caseId])}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div id="ev-run-panel">
        {open && shown && (
          <section
            className="ev-run-panel"
            aria-label={`${open.caseId}, trial ${open.trial}`}
          >
            <h3 className="ev-panel-title">
              {open.caseId} · trial {open.trial} · {TRIAL_WORD[shown.verdict]}
            </h3>
            {shown.grades.length === 0 && shown.reasons.length === 0 ? (
              <p className="ev-empty">
                No checks were recorded for this trial.
              </p>
            ) : (
              <ul className="ev-grades">
                {(shown.grades.length > 0 ? shown.grades : shown.reasons).map(
                  (g) => (
                    <li
                      key={`${g.dim}-${g.grader}`}
                      className={`ev-grade${
                        isJudgeGrader(g.grader) && !humanChecked(g)
                          ? " uncalibrated"
                          : ""
                      }`}
                    >
                      <span className="ev-grade-dim">{g.dim}</span>
                      <span className={`ev-grade-verdict ${g.verdict}`}>
                        {gradeWord(g)}
                      </span>
                      {g.reason && (
                        <span className="ev-grade-reason">{g.reason}</span>
                      )}
                    </li>
                  ),
                )}
              </ul>
            )}
            {shown.taskId !== "" && (
              <RouteLink
                to={{ view: "tasks", id: shown.taskId }}
                onOpen={onOpen}
                className="ev-open-task"
              >
                Open task {shown.taskId} ›
              </RouteLink>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
