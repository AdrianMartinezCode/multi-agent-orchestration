import { DomainError } from "../../../../core/shared/domain.error.ts";
import type { SkillScope } from "../model/skill-scope.ts";

/** The name is in use where the new skill would go. */
export class SkillNameTakenError extends DomainError {
  override readonly name = "SkillNameTakenError";
  readonly kind = "conflict";

  /** `scope` is that of the skill that has the name, `archived` its status. */
  constructor(name: string, scope: SkillScope, archived = false) {
    const todo = archived
      ? " by an archived skill; restore it and change it, or choose another name."
      : "; choose another name.";
    super(
      `The skill name \`${name}\` is taken in the scope \`${scope}\`${todo}`,
    );
  }
}
