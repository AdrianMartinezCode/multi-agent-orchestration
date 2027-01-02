import { DomainError } from "../../../../core/shared/domain.error.ts";

/** A skill that an agent lists stays active. */
export class SkillInUseError extends DomainError {
  override readonly name = "SkillInUseError";
  readonly kind = "conflict";

  constructor(
    skillName: string,
    readonly agents: readonly string[],
  ) {
    super(
      `The skill \`${skillName}\` is listed by ${agents.join(", ")}; remove it there first.`,
    );
  }
}
