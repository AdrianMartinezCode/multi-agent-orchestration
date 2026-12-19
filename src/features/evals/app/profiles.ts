import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import type { Team } from "../../../core/domain/team.ts";
import type { AgentSpec } from "../../../core/domain/types.ts";
import type { Profile } from "../domain/profile.ts";
import { profileOf, teamProfileOf } from "./field.ts";

/**
 * One error per `agent.md` or `team.md` whose `eval_profile` (or its default)
 * names a profile that is not in `evals/profiles`. A plugin's agent resolves
 * against the core profiles too, since a plugin has none of its own yet.
 */
export function profileErrors(
  specs: AgentSpec[],
  teams: Team[],
  profiles: Profile[],
): AgentConfigError[] {
  const known = new Set(profiles.map((p) => p.name));
  const missing = (file: string, name: string): AgentConfigError[] =>
    known.has(name)
      ? []
      : [
          new AgentConfigError(
            file,
            "eval_profile",
            `no profile "${name}" in evals/profiles`,
          ),
        ];
  return [
    ...specs.flatMap((s) => missing(`${s.dir}/agent.md`, profileOf(s))),
    ...teams.flatMap((t) => missing(`${t.dir}/team.md`, teamProfileOf(t))),
  ];
}
