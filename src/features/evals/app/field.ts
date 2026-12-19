import type { Team } from "../../../core/domain/team.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Fact, FieldSpec } from "../../types.ts";

/** The profile an agent without `eval_profile:` gets (ADR 0162 §3). */
export const DEFAULT_PROFILE = "default";
/** The profile a team without `eval_profile:` gets. */
export const DEFAULT_TEAM_PROFILE = "team";

/** The evals profile an agent is scored by, in `agent.md` (ADR 0162 §3). */
export const EVAL_PROFILE: FieldSpec = {
  key: "eval_profile",
  type: "string",
  specKey: "evalProfile",
};

/** The same key in `team.md`. */
export const EVAL_PROFILE_TEAM: FieldSpec = { ...EVAL_PROFILE };

/** Gets `get_eval_item` and reads the items judge tasks name (ADR 0162 §5). Core agents only. */
export const JUDGES_EVALS: FieldSpec = {
  key: "judges_evals",
  type: "boolean",
  specKey: "judgesEvals",
};

/** A spec with the keys this feature sets. */
export type EvalSpec = AgentSpec & {
  evalProfile?: string;
  judgesEvals?: boolean;
};

/** Whether the agent has `judges_evals: true`. */
export const judgesEvals = (spec: AgentSpec): boolean =>
  (spec as EvalSpec).judgesEvals === true;

/** `judges_evals(Agent)` for an agent with the key set to true. */
export const evalsFacts = (spec: AgentSpec): Fact[] =>
  judgesEvals(spec) ? [{ name: "judges_evals", args: [spec.id] }] : [];

/** The agent's profile name: its `eval_profile:`, else `default`. */
export const profileOf = (spec: AgentSpec): string =>
  (spec as EvalSpec).evalProfile ?? DEFAULT_PROFILE;

/** The team's profile name: its `eval_profile:`, else `team`. */
export const teamProfileOf = (team: Pick<Team, "fields">): string => {
  const name = team.fields?.evalProfile;
  return typeof name === "string" ? name : DEFAULT_TEAM_PROFILE;
};
