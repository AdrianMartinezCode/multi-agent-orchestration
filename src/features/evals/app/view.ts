// The scorecards the route and the CLI show (ADR 0162 §2): which targets exist,
// which profile scores each, and a scorecard per target. Pure; the folders and
// git are read by the caller.
import type { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import type { Team } from "../../../core/domain/team.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Profile } from "../domain/profile.ts";
import type { Scorecard, ScorecardsView } from "../domain/scorecard.ts";
import type { VersionSource } from "../ports/versions.ts";
import { profileOf, teamProfileOf } from "./field.ts";
import { profileErrors } from "./profiles.ts";
import {
  calibrationOf,
  type ScorecardReads,
  scorecardFor,
} from "./scorecard.ts";

/** A request the view cannot answer: a target that is not there, or a bad option. */
export class ScorecardsError extends Error {
  constructor(
    readonly code: "not_found" | "bad_request",
    message: string,
  ) {
    super(message);
    this.name = "ScorecardsError";
  }
}

/** What the scorecards are built from: the definitions, the profiles, the facts and the versions. */
export type ScorecardsInput = {
  specs: AgentSpec[];
  teams: Team[];
  profiles: Profile[];
  /** Profile files that did not load. */
  profileLoadErrors: AgentConfigError[];
  store: ScorecardReads;
  versions: VersionSource;
};

export type ScorecardsQuery = {
  target?: string;
  /** Already normalised by `parseSince`. */
  since?: string | null;
  bucket?: string;
};

const DAY_MS = 86_400_000;

/**
 * `--since` and `?since=` as an ISO time: an ISO date or date-time, or `<n>d`
 * for n days before `nowMs`. Null when none is given.
 */
export function parseSince(
  raw: string | undefined,
  nowMs: number,
): string | null {
  if (raw === undefined || raw === "") return null;
  const days = /^(\d+)d$/.exec(raw);
  if (days) return new Date(nowMs - Number(days[1]) * DAY_MS).toISOString();
  const ms = /^\d{4}-\d{2}-\d{2}/.test(raw) ? Date.parse(raw) : Number.NaN;
  if (Number.isNaN(ms)) {
    throw new ScorecardsError(
      "bad_request",
      `since must be an ISO date or a number of days like 7d, got '${raw}'`,
    );
  }
  return new Date(ms).toISOString();
}

/** The `problem` an `AgentConfigError` was built with: its message without the file and field. */
function problemOf(e: AgentConfigError): string {
  const prefix = `${e.file}: ${e.field ? `"${e.field}" ` : ""}`;
  return e.message.startsWith(prefix)
    ? e.message.slice(prefix.length)
    : e.message;
}

/** A target a scorecard is built for, with the folder its versions come from. */
export type ScorecardTarget = { target: string; profile: string; dir: string };

/**
 * The targets of a request: `query.target`, or every agent then every team.
 * Throws for a bad bucket or an unknown target. The route reads their folders'
 * git history before the view runs (ADR 0171).
 */
export function scorecardTargets(
  input: Pick<ScorecardsInput, "specs" | "teams">,
  query: ScorecardsQuery = {},
): ScorecardTarget[] {
  const { specs, teams } = input;
  if (query.bucket !== undefined && query.bucket !== "week") {
    throw new ScorecardsError(
      "bad_request",
      `bucket must be week, got '${query.bucket}'`,
    );
  }
  const targets = [
    ...[...specs]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((s) => ({
        target: s.id,
        profile: profileOf(s),
        dir: s.dir,
      })),
    ...[...teams]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((t) => ({
        target: `team:${t.id}`,
        profile: teamProfileOf(t),
        dir: t.dir,
      })),
  ];
  const wanted =
    query.target === undefined
      ? targets
      : targets.filter((t) => t.target === query.target);
  if (query.target !== undefined && wanted.length === 0) {
    throw new ScorecardsError(
      "not_found",
      `no agent or team '${query.target}'`,
    );
  }
  return wanted;
}

/** The scorecards of `query.target`, or of every agent and team; a target whose profile is missing is left out and named in `errors`. */
export function scorecardsView(
  input: ScorecardsInput,
  query: ScorecardsQuery = {},
): ScorecardsView {
  const { specs, teams, profiles, store, versions } = input;
  const wanted = scorecardTargets(input, query);
  const since = query.since ?? null;
  const byName = new Map(profiles.map((p) => [p.name, p]));
  // Calibration and the eval tasks do not depend on the target: read them once,
  // not per target.
  const calibration = calibrationOf(store);
  const evalTasks = store.evalTaskIds?.();
  const scorecards: Scorecard[] = [];
  for (const t of wanted) {
    const profile = byName.get(t.profile);
    if (!profile) continue;
    scorecards.push(
      scorecardFor(store, t.target, profile, {
        ...(since && { since }),
        ...(evalTasks && { evalTasks }),
        versions: versions.commits(t.dir, since ?? undefined),
        ...calibration,
      }),
    );
  }
  const errors = [
    ...input.profileLoadErrors,
    ...profileErrors(specs, teams, profiles),
  ].map((e) => ({ file: e.file, field: e.field, problem: problemOf(e) }));
  return { since, bucket: "week", scorecards, errors };
}
