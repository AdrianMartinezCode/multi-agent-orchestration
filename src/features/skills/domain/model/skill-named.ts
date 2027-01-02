// Finds one skill among those of a name, by its scope.
import { SkillNotFoundError } from "../errors/skill-not-found.error.ts";
import { SkillRefusedError } from "../errors/skill-refused.error.ts";
import type { Skill } from "./skill.ts";

/**
 * The skill of `name` among `skills`, the ones of that name, in `scope` when one
 * is given. A scope may be left out while one scope alone holds the name.
 */
export function skillNamed(
  skills: readonly Skill[],
  name: string,
  scope: string | undefined,
): Skill {
  const named = skills.filter((s) => scope === undefined || s.scope === scope);
  const [found, ...others] = named;
  if (!found) {
    const where = scope === undefined ? "" : ` in the scope \`${scope}\``;
    throw new SkillNotFoundError(`There is no skill \`${name}\`${where}.`);
  }
  if (others.length) {
    const scopes = named.map((s) => s.scope).join(", ");
    const problem = `\`${name}\` is in the scopes ${scopes}; say which one you mean.`;
    throw new SkillRefusedError([{ at: "scope", problem }]);
  }
  return found;
}
