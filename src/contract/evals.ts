// The wire types of evals scorecards (ADR 0162 §2), shared by the page, the
// CLI and the HTTP route. They are defined with the feature that builds them.
export type {
  Collaboration,
  Efficiency,
  Rate,
  Scorecard,
  ScorecardsView,
  ScorecardWeek,
  VersionMarker,
} from "../features/evals/domain/scorecard.ts";
