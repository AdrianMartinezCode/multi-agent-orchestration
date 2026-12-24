// The wire types of evals scorecards and runs (ADR 0162 §2), shared by the page,
// the CLI and the HTTP route. They are defined with the feature that builds them.

import type { LabellingView } from "../features/evals/app/labelling.ts";
import type { RunRecord } from "../features/evals/domain/run-view.ts";

// Automatic labelling (L2): every judged item with its state, and the settings.
export type {
  LabelEvidence as EvalLabelEvidence,
  LabellingItem as EvalLabellingItem,
  LabellingState as EvalLabellingState,
} from "../features/evals/domain/labelling.ts";
export type EvalLabellingView = LabellingView;
export type EvalLabellingSettings = LabellingView["settings"];

// A behaviour report as `GET /api/evals/reports` lists it (ADR 0173).
export type { ReportView as EvalReportView } from "../features/evals/app/reports.ts";
// A judge's agreement with the labels, and the judged items waiting for one.
export type {
  Calibration as EvalCalibration,
  CalibrationRow as EvalCalibrationRow,
  LabelQueueItem as EvalLabelQueueItem,
} from "../features/evals/domain/calibration.ts";
// A suite run: the list row, and the grid of cases by trials.
export type {
  CaseView as EvalCaseView,
  GradeView as EvalGradeView,
  PolicyView as EvalPolicyView,
  RunRecord as EvalRun,
  RunView as EvalRunView,
  TrialView as EvalTrialView,
} from "../features/evals/domain/run-view.ts";
export type {
  Collaboration,
  Efficiency,
  JudgeTile,
  Rate,
  Scorecard,
  ScorecardsView,
  ScorecardWeek,
  VersionMarker,
} from "../features/evals/domain/scorecard.ts";

/** `GET /api/evals/runs?target=`: newest first. `GET /api/evals/runs/:id` is an `EvalRunView`. */
export type EvalRunsView = { runs: RunRecord[] };
