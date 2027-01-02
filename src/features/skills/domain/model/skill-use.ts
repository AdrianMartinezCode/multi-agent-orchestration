// Which skill a reference names (docs/plan/skill-store/epics.md, "Resolving a
// name"), and whether what an agent lists uses a skill.

import type { Skill } from "./skill.ts";
import { readSkillRef, type SkillRef } from "./skill-ref.ts";
import type { SkillScope } from "./skill-scope.ts";

/** That of the plugin in `<plugin>.<name>`; without one, `global`. */
export function scopeOfRef({ plugin }: SkillRef): SkillScope {
  return plugin === null ? "global" : `plugin:${plugin}`;
}

/**
 * Whether `listed`, an entry of an agent's `skills:`, uses `skill`. A core
 * agent's own `x` and `shared:x` both use the global `x`. A plugin's agent uses
 * the store only by `shared:`, and only its own plugin has skills for it.
 */
export function usesSkill(
  listed: string,
  agentPlugin: string | undefined,
  skill: Pick<Skill, "name" | "scope">,
): boolean {
  const ref = readSkillRef(listed);
  if (ref === null || ref.name !== skill.name) return false;
  if (agentPlugin !== undefined && !ref.shared) return false;
  if (ref.plugin !== null && ref.plugin !== agentPlugin) return false;
  return scopeOfRef(ref) === skill.scope;
}
