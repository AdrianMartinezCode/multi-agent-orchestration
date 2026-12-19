// Reads what the scorecards are built from: the project's agents and teams,
// its profile files and the git history of each target's folder (ADR 0162 §2).
import type { Definitions } from "../../../ports/definitions.ts";
import type { ScorecardsInput } from "../app/view.ts";
import type { EvalsStore } from "../ports/store.ts";
import { GitVersions } from "./git-versions.ts";
import { loadProfiles } from "./profiles.ts";

/** Fresh on every call, so an edited agent or profile file applies at once. */
export function scorecardsInput(
  definitions: Definitions,
  store: Pick<EvalsStore, "scorecardFacts">,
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
