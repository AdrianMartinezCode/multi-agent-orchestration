// Reads what the scorecards are built from: the project's agents and teams,
// its profile files and the git history of each target's folder (ADR 0162 §2).
import type { Definitions } from "../../../ports/definitions.ts";
import type { ScorecardReads } from "../app/scorecard.ts";
import type { ScorecardsInput } from "../app/view.ts";
import { GitVersions } from "./git-versions.ts";
import { loadProfiles } from "./profiles.ts";

/** Fresh on every call, so an edited agent or profile file applies at once. */
export function scorecardsInput(
  definitions: Definitions,
  store: ScorecardReads,
): ScorecardsInput {
  const { profiles, errors } = loadProfiles(definitions.agentsDir);
  return {
    specs: definitions.specs(),
    teams: definitions.teams().teams,
    profiles,
    profileLoadErrors: errors,
    store,
    versions: new GitVersions(),
  };
}
