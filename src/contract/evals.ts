// The wire types of evals scorecards and runs (ADR 0162 §2), shared by the page,
// the CLI and the HTTP route. They are defined with the feature that builds them.
import type { RunRecord } from "../features/evals/domain/run-view.ts";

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
  Rate,
  Scorecard,
  ScorecardsView,
  ScorecardWeek,
  VersionMarker,
} from "../features/evals/domain/scorecard.ts";

/** `GET /api/evals/runs?target=`: newest first. `GET /api/evals/runs/:id` is an `EvalRunView`. */
export type EvalRunsView = { runs: RunRecord[] };
