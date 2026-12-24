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

/** Gets `get_label_item` and `submit_label`: it labels judged items (L2). Core agents only. */
export const LABELS_EVALS: FieldSpec = {
  key: "labels_evals",
  type: "boolean",
  specKey: "labelsEvals",
};

/** The roles of the evals team's agents (`runs_evals`, ADR 0162 §6). */
export const EVAL_ROLES = ["lead", "designer", "auditor"] as const;
export type EvalRole = (typeof EVAL_ROLES)[number];

/** Gets the evals team's tools, as one of its roles; the gate decides by role. Core agents only. */
export const RUNS_EVALS: FieldSpec = {
  key: "runs_evals",
  type: "string",
  specKey: "runsEvals",
};

/** A spec with the keys this feature sets. */
export type EvalSpec = AgentSpec & {
  evalProfile?: string;
  judgesEvals?: boolean;
  runsEvals?: string;
  labelsEvals?: boolean;
};

/** Whether the agent has `judges_evals: true`. */
export const judgesEvals = (spec: AgentSpec): boolean =>
  (spec as EvalSpec).judgesEvals === true;

/** Whether the agent has `labels_evals: true`. */
export const labelsEvals = (spec: AgentSpec): boolean =>
  (spec as EvalSpec).labelsEvals === true;

/** The agent's `runs_evals` role; null when unset or not one of the roles. */
export const runsEvals = (spec: AgentSpec): EvalRole | null => {
  const role = (spec as EvalSpec).runsEvals;
  return EVAL_ROLES.find((r) => r === role) ?? null;
};

/** `judges_evals(Agent)`, `runs_evals(Agent, Role)` and `labels_evals(Agent)` for the agents with the keys. */
export const evalsFacts = (spec: AgentSpec): Fact[] => {
  const role = runsEvals(spec);
  return [
    ...(judgesEvals(spec) ? [{ name: "judges_evals", args: [spec.id] }] : []),
    ...(role ? [{ name: "runs_evals", args: [spec.id, role] }] : []),
    ...(labelsEvals(spec) ? [{ name: "labels_evals", args: [spec.id] }] : []),
  ];
};

/** The agent's profile name: its `eval_profile:`, else `default`. */
export const profileOf = (spec: AgentSpec): string =>
  (spec as EvalSpec).evalProfile ?? DEFAULT_PROFILE;

/** The team's profile name: its `eval_profile:`, else `team`. */
export const teamProfileOf = (team: Pick<Team, "fields">): string => {
  const name = team.fields?.evalProfile;
  return typeof name === "string" ? name : DEFAULT_TEAM_PROFILE;
};
