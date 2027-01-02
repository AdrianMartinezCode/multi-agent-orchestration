import { DomainError } from "../../../../core/shared/domain.error.ts";

/** Someone else changed the skill since it was read, so nothing was written. */
export class SkillConflictError extends DomainError {
  override readonly name = "SkillConflictError";
  readonly kind = "conflict";

  /** `latestVersion`: given when the change is based on an older one. */
  constructor(skillName: string, latestVersion?: number) {
    super(
      latestVersion === undefined
        ? `The skill \`${skillName}\` changed since it was read; read it again.`
        : `The skill \`${skillName}\` is at version ${latestVersion}; base your change on it.`,
    );
  }
}
